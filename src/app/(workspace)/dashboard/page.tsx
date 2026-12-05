import Link from "next/link";
import {
  CheckSquare,
  FolderKanban,
  MessageCircleQuestion,
  PlusCircle,
  ShieldCheck,
} from "lucide-react";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function DashboardPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        description="Overview of active projects, developer approvals, pending clarifications, and brief readiness."
        actions={
          <Button asChild>
            <Link href="/projects/new">
              <PlusCircle className="h-4 w-4" />
              <span>New Project</span>
            </Link>
          </Button>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>Projects</span>
              <FolderKanban className="h-4 w-4 text-muted-foreground" />
            </CardDescription>
            <CardTitle className="text-2xl font-mono">0</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Connected via Supabase PostgreSQL once persistence is enabled.
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>Pending Approvals</span>
              <CheckSquare className="h-4 w-4 text-muted-foreground" />
            </CardDescription>
            <CardTitle className="text-2xl font-mono">0</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            AI-confirmed requirements still require developer sign-off.
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>Pending Clarifications</span>
              <MessageCircleQuestion className="h-4 w-4 text-muted-foreground" />
            </CardDescription>
            <CardTitle className="text-2xl font-mono">0</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Open client questions and unreviewed stakeholder responses.
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>Brief-Ready Projects</span>
              <ShieldCheck className="h-4 w-4 text-muted-foreground" />
            </CardDescription>
            <CardTitle className="text-2xl font-mono">0</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Scored against explainable readiness gates.
          </CardContent>
        </Card>
      </div>

      <EmptyState
        icon={FolderKanban}
        title="No projects stored yet"
        description="Your BriefReady workspace is initialized. Create a project to test validation contracts or connect Supabase Cloud credentials in .env.local to persist live projects."
        action={
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Button asChild>
              <Link href="/projects/new">Create Project</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/settings">Check Environment Setup</Link>
            </Button>
          </div>
        }
      />
    </div>
  );
}
