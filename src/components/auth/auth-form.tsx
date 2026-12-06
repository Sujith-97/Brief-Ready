"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowRight } from "lucide-react";
import { BrandLogo } from "@/components/layout/brand-logo";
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
    if (!supabase || !isSupabaseConfigured) {
      setMessage({
        type: "error",
        text: "Authentication is currently unavailable. Please try again later.",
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

      if (isLogin) {
        router.push("/dashboard");
        router.refresh();
        return;
      }

      setMessage({
        type: "success",
        text: "Account created. Check your inbox to confirm your email if verification is enabled.",
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-background flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center space-y-3">
          <BrandLogo href="/dashboard" />
          <div className="space-y-1">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">
              {isLogin ? "Sign in to BriefReady" : "Create your BriefReady account"}
            </h1>
            <p className="text-sm text-muted-foreground">
              {isLogin
                ? "Enter your credentials to access your project workspaces."
                : "Get started with AI-assisted requirement analysis and readiness tracking."}
            </p>
          </div>
        </div>

        <Card className="shadow-sm">
          <form onSubmit={(e) => void handleSubmit(e)}>
            <CardHeader className="pb-4">
              <CardTitle className="text-lg">
                {isLogin ? "Welcome back" : "Create account"}
              </CardTitle>
              <CardDescription>
                {isLogin
                  ? "Use your workspace email and password."
                  : "Sign up with your work email address."}
              </CardDescription>
            </CardHeader>

            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="auth-email">Email address</Label>
                <Input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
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
                  className={`flex items-start gap-2 rounded-lg border p-3 text-xs ${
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
                <span>
                  {loading
                    ? "Signing in..."
                    : isLogin
                      ? "Sign In"
                      : "Create Account"}
                </span>
                {!loading ? <ArrowRight className="h-4 w-4" /> : null}
              </Button>

              <div className="flex items-center justify-between w-full text-xs text-muted-foreground pt-1">
                <Link
                  href={isLogin ? "/signup" : "/login"}
                  className="font-medium text-primary hover:underline"
                >
                  {isLogin
                    ? "Need an account? Sign up"
                    : "Already have an account? Sign in"}
                </Link>
                <Link href="/dashboard" className="hover:text-foreground transition-colors">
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
