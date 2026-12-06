import { ProjectWorkspaceShell } from "@/components/projects/project-workspace-shell";
import { loadProjectOverviewData } from "@/lib/projects/load-project-overview";

export const dynamic = "force-dynamic";

interface ProjectWorkspacePageProps {
  params: Promise<{ projectId: string }>;
}

export default async function ProjectWorkspacePage({
  params,
}: ProjectWorkspacePageProps) {
  const { projectId } = await params;
  const overview = await loadProjectOverviewData(projectId);

  return <ProjectWorkspaceShell projectId={projectId} overview={overview} />;
}
