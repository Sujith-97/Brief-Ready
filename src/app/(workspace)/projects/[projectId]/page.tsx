import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { ProjectWorkspaceShell } from "@/components/projects/project-workspace-shell";
import { Button } from "@/components/ui/button";

interface ProjectWorkspacePageProps {
  params: Promise<{ projectId: string }>;
}

export default async function ProjectWorkspacePage({
  params,
}: ProjectWorkspacePageProps) {
  const { projectId } = await params;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Project Workspace"
        description={`Workspace shell for project ${projectId}.`}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/projects">
              <ArrowLeft className="h-4 w-4" />
              <span>All Projects</span>
            </Link>
          </Button>
        }
      />
      <ProjectWorkspaceShell projectId={projectId} />
    </div>
  );
}
