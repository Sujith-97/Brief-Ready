import Link from "next/link";
import { PlusCircle } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { ProjectsListClient } from "@/components/projects/projects-list-client";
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

      <ProjectsListClient />
    </div>
  );
}
