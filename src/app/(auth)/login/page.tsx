import { AuthForm } from "@/components/auth/auth-form";
import { getPublicEnv } from "@/lib/env";

export default function LoginPage() {
  const { isSupabaseConfigured } = getPublicEnv();
  return <AuthForm mode="login" isSupabaseConfigured={isSupabaseConfigured} />;
}
