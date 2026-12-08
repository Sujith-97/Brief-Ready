import "server-only";

import { ApiError } from "@google/genai";
import { z } from "zod";
import { requireGeminiClient, type GeminiClientHandle } from "./client";
import {
  GeminiInvalidOutputError,
  GeminiTimeoutError,
  GeminiUpstreamError,
} from "./errors";

export const DEFAULT_GEMINI_TEMPERATURE = 0.1;
export const DEFAULT_GEMINI_TIMEOUT_MS = 30_000;

export type GeminiJsonSchemaType =
  | "object"
  | "array"
  | "string"
  | "number"
  | "integer"
  | "boolean"
  | "null";

/**
 * Subset of JSON Schema properties supported by @google/genai's
 * GenerateContentConfig.responseJsonSchema.
 */
export interface GeminiJsonSchema {
  $id?: string;
  $defs?: Record<string, GeminiJsonSchema>;
  $ref?: string;
  $anchor?: string;
  type?: GeminiJsonSchemaType | GeminiJsonSchemaType[];
  format?: string;
  title?: string;
  description?: string;
  enum?: Array<string | number>;
  items?: GeminiJsonSchema;
  prefixItems?: GeminiJsonSchema[];
  minItems?: number;
  maxItems?: number;
  minimum?: number;
  maximum?: number;
  anyOf?: GeminiJsonSchema[];
  oneOf?: GeminiJsonSchema[];
  properties?: Record<string, GeminiJsonSchema>;
  additionalProperties?: boolean | GeminiJsonSchema;
  required?: string[];
  propertyOrdering?: string[];
}

export interface GenerateStructuredOutputOptions<
  TSchema extends z.ZodTypeAny,
> {
  systemInstruction: string;
  userPrompt: string;
  responseJsonSchema: GeminiJsonSchema;
  schema: TSchema;
  model?: string;
  temperature?: number;
  timeoutMs?: number;
  maxOutputTokens?: number;
  clientHandle?: GeminiClientHandle;
  abortSignal?: AbortSignal;
}

function validateInvocationOptions<TSchema extends z.ZodTypeAny>(
  options: GenerateStructuredOutputOptions<TSchema>,
): { timeoutMs: number; temperature: number } {
  if (!options.systemInstruction.trim()) {
    throw new RangeError("systemInstruction must be a non-empty string.");
  }
  if (!options.userPrompt.trim()) {
    throw new RangeError("userPrompt must be a non-empty string.");
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError("timeoutMs must be a positive finite number.");
  }

  const temperature = options.temperature ?? DEFAULT_GEMINI_TEMPERATURE;
  if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
    throw new RangeError("temperature must be a finite number between 0 and 2.");
  }

  return { timeoutMs, temperature };
}

function isAbortError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "AbortError" ||
      error.message.toLowerCase().includes("aborted"))
  );
}

function resolveAbortReasonError(signal: AbortSignal): Error {
  const reason = signal.reason;
  if (reason instanceof Error) {
    return reason;
  }

  const err = new Error(
    typeof reason === "string" && reason.trim()
      ? reason
      : "Gemini structured output request aborted.",
  );
  err.name = "AbortError";
  return err;
}

/**
 * Executes a server-only Gemini request configured for JSON Schema structured output,
 * enforces timeout cancellation, parses JSON strictly without repair, and validates
 * the parsed payload against the supplied Zod schema.
 */
export async function generateStructuredOutput<TSchema extends z.ZodTypeAny>(
  options: GenerateStructuredOutputOptions<TSchema>,
): Promise<z.output<TSchema>> {
  const { timeoutMs, temperature } = validateInvocationOptions(options);
  const externalSignal = options.abortSignal;
  if (externalSignal?.aborted) {
    throw resolveAbortReasonError(externalSignal);
  }

  const handle = options.clientHandle ?? requireGeminiClient();
  const model = options.model ?? handle.model;

  const controller = new AbortController();
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  let removeExternalAbortListener: (() => void) | undefined;

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timeoutId = setTimeout(() => {
      timedOut = true;
      const timeoutError = new GeminiTimeoutError(timeoutMs);
      controller.abort(timeoutError);
      reject(timeoutError);
    }, timeoutMs);
  });

  const racePromises: Array<Promise<never>> = [timeoutPromise];
  if (externalSignal) {
    racePromises.push(
      new Promise<never>((_resolve, reject) => {
        const handleAbort = () => {
          const abortError = resolveAbortReasonError(externalSignal);
          controller.abort(abortError);
          reject(abortError);
        };
        externalSignal.addEventListener("abort", handleAbort, { once: true });
        removeExternalAbortListener = () => {
          externalSignal.removeEventListener("abort", handleAbort);
        };
      }),
    );
  }

  let response;
  try {
    const requestPromise = handle.client.models.generateContent({
      model,
      contents: options.userPrompt,
      config: {
        systemInstruction: options.systemInstruction,
        temperature,
        responseMimeType: "application/json",
        responseJsonSchema: options.responseJsonSchema,
        abortSignal: controller.signal,
        httpOptions: { timeout: timeoutMs },
        ...(options.maxOutputTokens !== undefined
          ? { maxOutputTokens: options.maxOutputTokens }
          : {}),
      },
    });

    response = await Promise.race([requestPromise, ...racePromises]);
  } catch (error) {
    if (externalSignal?.aborted && !timedOut) {
      throw resolveAbortReasonError(externalSignal);
    }
    if (error instanceof GeminiTimeoutError) {
      throw error;
    }
    if (controller.signal.aborted || isAbortError(error)) {
      throw new GeminiTimeoutError(timeoutMs, { cause: error });
    }
    if (error instanceof ApiError) {
      throw new GeminiUpstreamError(
        `Gemini API request failed (${error.status}): ${error.message}`,
        { upstreamStatus: error.status, cause: error },
      );
    }

    const detail =
      error instanceof Error ? error.message : "Unknown upstream error";
    throw new GeminiUpstreamError(`Gemini API request failed: ${detail}`, {
      cause: error,
    });
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
    removeExternalAbortListener?.();
  }

  const rawText = response.text;
  const finishReason = response.candidates?.[0]?.finishReason;
  const blockReason = response.promptFeedback?.blockReason;

  if (!rawText || !rawText.trim()) {
    throw new GeminiInvalidOutputError(
      "EMPTY_RESPONSE",
      "Gemini returned an empty response body.",
      { finishReason, blockReason },
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (error) {
    throw new GeminiInvalidOutputError(
      "MALFORMED_JSON",
      "Gemini returned malformed JSON that failed strict parsing.",
      { finishReason, blockReason, cause: error },
    );
  }

  const validated = options.schema.safeParse(parsed);
  if (!validated.success) {
    throw new GeminiInvalidOutputError(
      "SCHEMA_VALIDATION_FAILED",
      "Gemini JSON response failed Zod schema validation.",
      {
        finishReason,
        blockReason,
        validationIssues: validated.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
          code: issue.code,
        })),
      },
    );
  }

  return validated.data;
}
