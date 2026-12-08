"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, FileCheck2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export interface AuthFormProps {
  mode: "login" | "signup";
  isSupabaseConfigured: boolean;
}

export function AuthForm({ mode, isSupabaseConfigured }: AuthFormProps) {
  const router = useRouter();
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const [message, setMessage] = React.useState<{
    type: "error" | "success";
    text: string;
  } | null>(null);

  const isLogin = mode === "login";

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setMessage(null);

    const supabase = createSupabaseBrowserClient();
    if (!supabase) {
      setMessage({
        type: "error",
        text: "Supabase Auth is not configured yet. Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY to .env.local.",
      });
      return;
    }

    setLoading(true);
    try {
      const result = isLogin
        ? await supabase.auth.signInWithPassword({ email, password })
        : await supabase.auth.signUp({ email, password });

      if (result.error) {
        setMessage({ type: "error", text: result.error.message });
        return;
      }

      const hasActiveSession =
        isLogin || Boolean("session" in result.data && result.data.session);

      setMessage({
        type: "success",
        text: isLogin
          ? "Signed in with Supabase Auth. Redirecting to Projects..."
          : hasActiveSession
            ? "Account created and signed in. Redirecting to Projects..."
            : "Account created. Check your email if confirmation is enabled.",
      });

      if (hasActiveSession) {
        router.push("/projects");
        router.refresh();
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-6">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center space-y-2">
          <Link
            href="/dashboard"
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-primary text-primary-foreground"
          >
            <FileCheck2 className="h-5 w-5" />
          </Link>
          <h1 className="text-xl font-semibold tracking-tight">
            {isLogin ? "Sign in to BriefReady" : "Create your BriefReady account"}
          </h1>
          <p className="text-sm text-muted-foreground">
            {isLogin
              ? "Authenticate via Supabase Cloud Auth to access your project workspaces."
              : "Register with Supabase Cloud Auth to begin managing project briefs."}
          </p>
        </div>

        <Card>
          <form onSubmit={(e) => void handleSubmit(e)}>
            <CardHeader>
              <CardTitle>{isLogin ? "Login" : "Sign Up"}</CardTitle>
              <CardDescription>
                Supabase status:{" "}
                <span className="font-medium text-foreground">
                  {isSupabaseConfigured ? "Ready" : "Environment variables pending"}
                </span>
              </CardDescription>
            </CardHeader>

            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="auth-email">Email</Label>
                <Input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="developer@company.com"
                  required
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="auth-password">Password</Label>
                <Input
                  id="auth-password"
                  type="password"
                  autoComplete={isLogin ? "current-password" : "new-password"}
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  required
                />
              </div>

              {message ? (
                <div
                  role="status"
                  className={`flex items-start gap-2 rounded-md border p-3 text-xs ${
                    message.type === "error"
                      ? "border-red-200 bg-red-50 text-red-800"
                      : "border-emerald-200 bg-emerald-50 text-emerald-800"
                  }`}
                >
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{message.text}</span>
                </div>
              ) : null}
            </CardContent>

            <CardFooter className="flex flex-col gap-3 border-t border-border pt-4">
              <Button type="submit" className="w-full" disabled={loading}>
                {loading
                  ? "Processing..."
                  : isLogin
                    ? "Sign In"
                    : "Create Account"}
              </Button>

              <div className="flex items-center justify-between w-full text-xs text-muted-foreground">
                <Link
                  href={isLogin ? "/signup" : "/login"}
                  className="text-blue-700 hover:underline"
                >
                  {isLogin
                    ? "Need an account? Sign up"
                    : "Already have an account? Login"}
                </Link>
                <Link href="/dashboard" className="hover:underline">
                  Back to Dashboard
                </Link>
              </div>
            </CardFooter>
          </form>
        </Card>
      </div>
    </div>
  );
}
