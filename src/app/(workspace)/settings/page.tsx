import Link from "next/link";
import { CheckCircle2, Mail, ShieldCheck, User as UserIcon } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { toUserProfileSummary } from "@/lib/auth/user-profile";
import { getPublicEnv } from "@/lib/env";
import { getServerEnv } from "@/lib/env.server";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const authResult = await getAuthenticatedUser();
  const user =
    authResult.status === "authenticated"
      ? toUserProfileSummary(authResult.user)
      : null;

  const publicEnv = getPublicEnv();
  const serverEnv = getServerEnv();

  const serviceItems = [
    {
      name: "Workspace Authentication",
      description: "Account login, session management, and access control.",
      available: publicEnv.isSupabaseConfigured,
    },
    {
      name: "Cloud Persistence",
      description: "Project storage, requirements, briefs, and readiness snapshots.",
      available: publicEnv.isSupabaseConfigured && serverEnv.isSupabaseAdminConfigured,
    },
    {
      name: "AI Requirement Analysis",
      description: "Automated extraction, gap detection, and clarification drafting.",
      available: serverEnv.isGeminiConfigured,
    },
  ];

  return (
    <div className="space-y-6 max-w-4xl">
      <PageHeader
        title="Account Settings"
        description="Manage your profile details and view workspace service availability."
      />

      <Card id="profile">
        <CardHeader>
          <div className="flex items-center gap-2">
            <UserIcon className="h-4 w-4 text-primary" />
            <CardTitle>My Profile</CardTitle>
          </div>
          <CardDescription>
            Your active workspace identity and account details.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {user ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-lg border border-border bg-slate-50/60 p-4">
              <div className="flex items-center gap-3.5">
                <Avatar initials={user.initials} size="lg" />
                <div className="space-y-0.5">
                  <p className="text-sm font-semibold text-foreground">
                    {user.name}
                  </p>
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Mail className="h-3.5 w-3.5" />
                    <span>{user.email}</span>
                  </p>
                </div>
              </div>
              <Badge variant="success">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Signed in</span>
              </Badge>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-lg border border-dashed border-border bg-slate-50/50 p-4">
              <div className="space-y-1">
                <p className="text-sm font-medium text-foreground">
                  Not signed in
                </p>
                <p className="text-xs text-muted-foreground">
                  Sign in to view your account profile and manage saved projects.
                </p>
              </div>
              <Button asChild size="sm">
                <Link href="/login">Sign In</Link>
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-primary" />
            <CardTitle>Workspace Services</CardTitle>
          </div>
          <CardDescription>
            Operational status for core platform capabilities.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y divide-border">
            {serviceItems.map((item) => (
              <li
                key={item.name}
                className="flex flex-wrap items-center justify-between gap-3 py-3.5 text-sm"
              >
                <div className="space-y-0.5">
                  <p className="font-medium text-foreground">{item.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {item.description}
                  </p>
                </div>
                <Badge variant={item.available ? "success" : "secondary"}>
                  {item.available ? "Connected" : "Standby"}
                </Badge>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
