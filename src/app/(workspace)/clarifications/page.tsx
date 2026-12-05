import Link from "next/link";
import { MessageCircleQuestion } from "lucide-react";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";

export default function ClarificationsPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Clarifications"
        description="Track client clarification questions and review incoming stakeholder responses before applying requirement updates."
      />

      <EmptyState
        icon={MessageCircleQuestion}
        title="No clarification threads yet"
        description="Clarification questions linked to unclear requirements and missing decisions across your projects will appear here. All client answers enter pending_review for developer approval."
        action={
          <Button asChild variant="outline">
            <Link href="/projects">Browse Projects</Link>
          </Button>
        }
      />
    </div>
  );
}
