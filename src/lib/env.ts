import { z } from "zod";

const publicEnvSchema = z.object({
  NEXT_PUBLIC_APP_URL: z.string().url().optional(),
  NEXT_PUBLIC_SUPABASE_URL: z.string().url().optional(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1).optional(),
});

export interface PublicEnv {
  appUrl: string;
  supabaseUrl: string | null;
  supabaseAnonKey: string | null;
  isSupabaseConfigured: boolean;
}

function normalizeEnvValue(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith("your-")) {
    return undefined;
  }
  return trimmed;
}

export function getPublicEnv(): PublicEnv {
  const parsed = publicEnvSchema.safeParse({
    NEXT_PUBLIC_APP_URL: normalizeEnvValue(process.env.NEXT_PUBLIC_APP_URL),
    NEXT_PUBLIC_SUPABASE_URL: normalizeEnvValue(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
    ),
    NEXT_PUBLIC_SUPABASE_ANON_KEY: normalizeEnvValue(
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    ),
  });

  const data = parsed.success ? parsed.data : {};
  const supabaseUrl = data.NEXT_PUBLIC_SUPABASE_URL ?? null;
  const supabaseAnonKey = data.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? null;

  return {
    appUrl: data.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
    supabaseUrl,
    supabaseAnonKey,
    isSupabaseConfigured: Boolean(supabaseUrl && supabaseAnonKey),
  };
}
