import { AppShell } from "@/components/layout/app-shell";
import { getPublicEnv } from "@/lib/env";

export default function WorkspaceLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { isSupabaseConfigured } = getPublicEnv();

  return (
    <AppShell isSupabaseConfigured={isSupabaseConfigured}>
      {children}
    </AppShell>
  );
}
