import { AppShell } from "@/components/layout/app-shell";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { toUserProfileSummary } from "@/lib/auth/user-profile";

export const dynamic = "force-dynamic";

export default async function WorkspaceLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const authResult = await getAuthenticatedUser();
  const user =
    authResult.status === "authenticated"
      ? toUserProfileSummary(authResult.user)
      : null;

  return <AppShell user={user}>{children}</AppShell>;
}
