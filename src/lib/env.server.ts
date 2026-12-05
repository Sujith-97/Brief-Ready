import "server-only";

import { z } from "zod";

const serverEnvSchema = z.object({
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1).optional(),
  GEMINI_API_KEY: z.string().min(1).optional(),
  GEMINI_MODEL: z.string().min(1).optional(),
});

export interface ServerEnv {
  supabaseServiceRoleKey: string | null;
  geminiApiKey: string | null;
  geminiModel: string;
  isGeminiConfigured: boolean;
  isSupabaseAdminConfigured: boolean;
}

function normalizeServerValue(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith("your-")) {
    return undefined;
  }
  return trimmed;
}

export function getServerEnv(): ServerEnv {
  const parsed = serverEnvSchema.safeParse({
    SUPABASE_SERVICE_ROLE_KEY: normalizeServerValue(
      process.env.SUPABASE_SERVICE_ROLE_KEY,
    ),
    GEMINI_API_KEY: normalizeServerValue(process.env.GEMINI_API_KEY),
    GEMINI_MODEL: normalizeServerValue(process.env.GEMINI_MODEL),
  });

  const data = parsed.success ? parsed.data : {};
  const supabaseServiceRoleKey = data.SUPABASE_SERVICE_ROLE_KEY ?? null;
  const geminiApiKey = data.GEMINI_API_KEY ?? null;

  return {
    supabaseServiceRoleKey,
    geminiApiKey,
    geminiModel: data.GEMINI_MODEL ?? "gemini-2.5-flash",
    isGeminiConfigured: Boolean(geminiApiKey),
    isSupabaseAdminConfigured: Boolean(supabaseServiceRoleKey),
  };
}
