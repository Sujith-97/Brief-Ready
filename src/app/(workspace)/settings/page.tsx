import { ShieldCheck } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getPublicEnv } from "@/lib/env";
import { getServerEnv } from "@/lib/env.server";

export const dynamic = "force-dynamic";

export default function SettingsPage() {
  const publicEnv = getPublicEnv();
  const serverEnv = getServerEnv();

  const checks = [
    {
      name: "NEXT_PUBLIC_SUPABASE_URL",
      scope: "Public / Client + Server",
      configured: Boolean(publicEnv.supabaseUrl),
    },
    {
      name: "NEXT_PUBLIC_SUPABASE_ANON_KEY",
      scope: "Public / Client + Server",
      configured: Boolean(publicEnv.supabaseAnonKey),
    },
    {
      name: "SUPABASE_SERVICE_ROLE_KEY",
      scope: "Server-Only",
      configured: serverEnv.isSupabaseAdminConfigured,
    },
    {
      name: "GEMINI_API_KEY",
      scope: "Server-Only",
      configured: serverEnv.isGeminiConfigured,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Environment readiness and security status for Supabase Cloud and Google Gemini."
      />

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-blue-600" />
            <CardTitle>Configuration Status</CardTitle>
          </div>
          <CardDescription>
            Values are never displayed here. Copy{" "}
            <code className="font-mono text-xs">.env.example</code> to{" "}
            <code className="font-mono text-xs">.env.local</code> for local
            development.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y divide-border">
            {checks.map((check) => (
              <li
                key={check.name}
                className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
              >
                <div>
                  <p className="font-mono text-xs font-semibold text-foreground">
                    {check.name}
                  </p>
                  <p className="text-xs text-muted-foreground">{check.scope}</p>
                </div>
                <Badge variant={check.configured ? "success" : "warning"}>
                  {check.configured ? "Configured" : "Not configured"}
                </Badge>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
