import { ClarificationsWorkspace } from "@/components/clarifications/clarifications-workspace";
import { loadAllClarificationsData } from "@/lib/clarifications/load-all-clarifications";

export const dynamic = "force-dynamic";

export default async function ClarificationsPage() {
  const data = await loadAllClarificationsData();

  return (
    <ClarificationsWorkspace
      mode="global"
      projects={data.projects}
      initialClarifications={data.clarifications}
      requirements={data.requirements}
      missingInformation={data.missingInformation}
      serviceAvailable={data.serviceAvailable}
    />
  );
}
