import Link from "next/link";
import { PlusCircle } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { ProjectsDirectory } from "@/components/projects/projects-directory";
import { Button } from "@/components/ui/button";
import { loadProjectsListData } from "@/lib/projects/load-projects-list";

export const dynamic = "force-dynamic";

interface ProjectsPageProps {
  searchParams: Promise<{ view?: string; q?: string }>;
}

export default async function ProjectsPage({ searchParams }: ProjectsPageProps) {
  const params = await searchParams;
  const view =
    params.view === "active" || params.view === "completed"
      ? params.view
      : "all";
  const query = params.q?.trim() ?? "";

  const data = await loadProjectsListData();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Projects"
        description="Search, filter, and manage client project workspaces and readiness progress."
        actions={
          <Button asChild>
            <Link href="/projects/new">
              <PlusCircle className="h-4 w-4" />
              <span>New Project</span>
            </Link>
          </Button>
        }
      />

      <ProjectsDirectory
        items={data.items}
        initialView={view}
        initialQuery={query}
        authStatus={data.authStatus}
      />
    </div>
  );
}
