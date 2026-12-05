import { AuthForm } from "@/components/auth/auth-form";
import { getPublicEnv } from "@/lib/env";

export default function SignupPage() {
  const { isSupabaseConfigured } = getPublicEnv();
  return <AuthForm mode="signup" isSupabaseConfigured={isSupabaseConfigured} />;
}
