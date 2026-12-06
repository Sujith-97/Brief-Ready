import "server-only";

export type LogLevel = "info" | "warn" | "error";

export interface LogContext {
  requestId?: string;
  module?: string;
  userId?: string;
  [key: string]: unknown;
}

const REDACTED = "[REDACTED]";
const MAX_DEPTH = 6;

const SENSITIVE_KEY_PATTERN =
  /^(authorization|proxy-authorization|www-authenticate|cookie|set-cookie|x-api-key|x_api_key|x-auth-token|x-access-token|x-refresh-token|x-csrf-token|x-xsrf-token|x-supabase-auth|x-session-id|session-id|sessionid|password|passwd|secret|token|apikey|api-key|api_key|service_role|service_role_key|servicerolekey|private_key|credentials?|raw_?body|request_?body|req_?body|json_?body|body|raw_?input|raw_?input_?text|input_?text|source_?text|payload|request_?payload|raw_?payload|form_?data|process_?env|env_?vars)$/i;

const SENSITIVE_KEY_SUBSTRING_PATTERN =
  /(password|passwd|secret|token|api[-_]?key|service[_-]?role|private[_-]?key|authorization|cookie|credential|session[-_]?id|raw[-_]?input|raw[-_]?body|request[-_]?body|request[-_]?payload)/i;

const SECRET_VALUE_PATTERNS: ReadonlyArray<{ pattern: RegExp; replacement: string }> = [
  { pattern: /\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/]+=*/gi, replacement: "$1 [REDACTED]" },
  {
    pattern: /\b((?:postgres(?:ql)?|mysql|redis|amqps?|https?):\/\/[^:\s/@]+:)([^@\s/]+)@/gi,
    replacement: "$1[REDACTED]@",
  },
  {
    pattern: /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\b/g,
    replacement: "[REDACTED_JWT]",
  },
  { pattern: /\bAIza[0-9A-Za-z_-]{20,}\b/g, replacement: "[REDACTED_API_KEY]" },
  { pattern: /\bsb_(?:secret|publishable)_[A-Za-z0-9_-]+\b/g, replacement: "[REDACTED_KEY]" },
  { pattern: /\bsbp_[A-Za-z0-9]{16,}\b/g, replacement: "[REDACTED_KEY]" },
  {
    pattern:
      /\b(?:sk-[A-Za-z0-9_-]{16,}|sk_(?:live|test)_[A-Za-z0-9]{16,}|whsec_[A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,})\b/g,
    replacement: "[REDACTED_KEY]",
  },
  {
    pattern:
      /([?&](?:x[-_]?api[-_]?key|api[-_]?key|apikey|access[-_]?token|refresh[-_]?token|id[-_]?token|auth[-_]?token|token|secret|password|passwd|key|auth|signature|sig|jwt|session|code)=)([^&#\s"']+)/gi,
    replacement: "$1[REDACTED]",
  },
  {
    pattern:
      /\b(x[-_]?api[-_]?key|x[-_]?auth[-_]?token|proxy[-_]?authorization|authorization|set[-_]?cookie|cookie|password|passwd|client[-_]?secret|service[-_]?role[-_]?key|private[-_]?key|access[-_]?token|refresh[-_]?token|id[-_]?token|secret|token|apikey|api[-_]?key)\s*[:=]\s*("[^"]*"|'[^']*'|[^\s,;&"']+)/gi,
    replacement: "$1=[REDACTED]",
  },
  {
    pattern: /\bFailing row contains\s*\([^\n]*/gi,
    replacement: "Failing row contains ([REDACTED])",
  },
  {
    pattern:
      /\bKey\s*\(([^)\n]+)\)\s*=\s*\([^\n]*?\)(?=\s+(?:already exists|is not present)\b|\s*$)/gi,
    replacement: "Key ($1)=([REDACTED])",
  },
  {
    pattern: /\bKey\s*\(([^)\n]+)\)\s*=\s*\([^\n]*/gi,
    replacement: "Key ($1)=([REDACTED])",
  },
  {
    pattern: /\b(invalid input syntax for type\s+[a-zA-Z0-9_[\]\s]+:\s*)"[^"\n]*"/gi,
    replacement: '$1"[REDACTED]"',
  },
  {
    pattern: /\b(invalid input value for enum\s+[a-zA-Z0-9_.\s]+:\s*)"[^"\n]*"/gi,
    replacement: '$1"[REDACTED]"',
  },
];

const SERVER_SECRET_ENV_NAMES = [
  "SUPABASE_SERVICE_ROLE_KEY",
  "GEMINI_API_KEY",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
] as const;

function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_PATTERN.test(key) || SENSITIVE_KEY_SUBSTRING_PATTERN.test(key);
}

export function redactSensitiveText(text: string): string {
  let sanitized = text;

  for (const envName of SERVER_SECRET_ENV_NAMES) {
    const envValue = process.env[envName]?.trim();
    if (envValue && envValue.length >= 8 && !envValue.startsWith("your-")) {
      sanitized = sanitized.split(envValue).join(REDACTED);
    }
  }

  for (const { pattern, replacement } of SECRET_VALUE_PATTERNS) {
    sanitized = sanitized.replace(pattern, replacement);
  }

  return sanitized;
}

function sanitizeError(error: Error, depth: number, seen: WeakSet<object>): Record<string, unknown> {
  const safeError: Record<string, unknown> = {
    name: error.name,
    message: redactSensitiveText(error.message),
  };

  const errorRecord = error as unknown as Record<string, unknown>;
  if (typeof errorRecord.code === "string") {
    safeError.code = redactSensitiveText(errorRecord.code);
  } else if (typeof errorRecord.code === "number") {
    safeError.code = errorRecord.code;
  }
  if (typeof errorRecord.statusCode === "number") {
    safeError.statusCode = errorRecord.statusCode;
  }
  if (error.cause !== undefined && depth < MAX_DEPTH) {
    safeError.cause = sanitizeValue(error.cause, depth + 1, seen);
  }

  return safeError;
}

export function sanitizeLogValue(value: unknown): unknown {
  return sanitizeValue(value, 0, new WeakSet<object>());
}

function sanitizeValue(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) {
    return value;
  }

  if (typeof value === "string") {
    return redactSensitiveText(value);
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }

  if (typeof value === "bigint") {
    return value.toString();
  }

  if (depth >= MAX_DEPTH) {
    return "[Truncated]";
  }

  if (value instanceof Error) {
    if (seen.has(value)) {
      return "[Circular]";
    }
    seen.add(value);
    return sanitizeError(value, depth, seen);
  }

  if (value instanceof URL) {
    return redactSensitiveText(value.toString());
  }

  if (value instanceof URLSearchParams) {
    const paramEntries: Record<string, unknown> = {};
    value.forEach((paramValue, paramKey) => {
      paramEntries[paramKey] =
        isSensitiveKey(paramKey) || /^(key|auth|sig|signature|code)$/i.test(paramKey)
          ? REDACTED
          : redactSensitiveText(paramValue);
    });
    return paramEntries;
  }

  if (value instanceof Headers) {
    const headerEntries: Record<string, unknown> = {};
    value.forEach((headerValue, headerKey) => {
      headerEntries[headerKey] = isSensitiveKey(headerKey)
        ? REDACTED
        : redactSensitiveText(headerValue);
    });
    return headerEntries;
  }

  if (Array.isArray(value)) {
    if (seen.has(value)) {
      return "[Circular]";
    }
    seen.add(value);
    return value.map((item) => sanitizeValue(item, depth + 1, seen));
  }

  if (typeof value === "object") {
    if (seen.has(value)) {
      return "[Circular]";
    }
    seen.add(value);

    const record = value as Record<string, unknown>;
    const sanitizedObject: Record<string, unknown> = {};

    for (const [key, entryValue] of Object.entries(record)) {
      if (isSensitiveKey(key)) {
        sanitizedObject[key] = REDACTED;
      } else {
        sanitizedObject[key] = sanitizeValue(entryValue, depth + 1, seen);
      }
    }

    return sanitizedObject;
  }

  return String(value);
}

function writeLog(level: LogLevel, message: string, context: LogContext = {}): void {
  const sanitizedContext = sanitizeLogValue(context) as Record<string, unknown>;
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message: redactSensitiveText(message),
    ...sanitizedContext,
  };

  const serialized = JSON.stringify(entry);

  if (level === "error") {
    console.error(serialized);
  } else if (level === "warn") {
    console.warn(serialized);
  } else {
    console.info(serialized);
  }
}

export const logger = {
  info(message: string, context?: LogContext) {
    writeLog("info", message, context);
  },
  warn(message: string, context?: LogContext) {
    writeLog("warn", message, context);
  },
  error(message: string, context?: LogContext) {
    writeLog("error", message, context);
  },
};
