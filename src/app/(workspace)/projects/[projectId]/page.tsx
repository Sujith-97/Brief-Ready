import { ProjectWorkspaceShell } from "@/components/projects/project-workspace-shell";
import { loadProjectOverviewData } from "@/lib/projects/load-project-overview";

export const dynamic = "force-dynamic";

interface ProjectWorkspacePageProps {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ tab?: string; req?: string }>;
}

export default async function ProjectWorkspacePage({
  params,
  searchParams,
}: ProjectWorkspacePageProps) {
  const [{ projectId }, query] = await Promise.all([params, searchParams]);
  const overview = await loadProjectOverviewData(projectId);

  return (
    <ProjectWorkspaceShell
      projectId={projectId}
      overview={overview}
      initialTab={query.tab}
      initialRequirementId={query.req}
    />
  );
}
