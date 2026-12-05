import Link from "next/link";
import { FolderKanban, PlusCircle } from "lucide-react";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";

export default function ProjectsPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Projects"
        description="Manage client engagements, source materials, requirement reviews, and readiness status."
        actions={
          <Button asChild>
            <Link href="/projects/new">
              <PlusCircle className="h-4 w-4" />
              <span>New Project</span>
            </Link>
          </Button>
        }
      />

      <EmptyState
        icon={FolderKanban}
        title="No projects available"
        description="Projects created via Supabase persistence will list here. You can start a new project or preview the dynamic project workspace route."
        action={
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Button asChild>
              <Link href="/projects/new">Create New Project</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/projects/00000000-0000-0000-0000-000000000000">
                Open Workspace Shell
              </Link>
            </Button>
          </div>
        }
      />
    </div>
  );
}
