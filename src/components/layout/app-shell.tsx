"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  FileCheck2,
  FolderKanban,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  MessageCircleQuestion,
  PlusCircle,
  Settings,
  UserPlus,
  X,
} from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const PRIMARY_NAV_ITEMS: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/projects", label: "Projects", icon: FolderKanban },
  { href: "/projects/new", label: "New Project", icon: PlusCircle },
  { href: "/clarifications", label: "Clarifications", icon: MessageCircleQuestion },
  { href: "/settings", label: "Settings", icon: Settings },
];

const AUTH_NAV_ITEMS: NavItem[] = [
  { href: "/login", label: "Login", icon: LogIn },
  { href: "/signup", label: "Signup", icon: UserPlus },
];

export interface AppShellProps {
  children: React.ReactNode;
  isSupabaseConfigured?: boolean;
}

export function AppShell({
  children,
  isSupabaseConfigured = false,
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [signedInEmail, setSignedInEmail] = React.useState<string | null>(null);
  const [signingOut, setSigningOut] = React.useState(false);

  React.useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  React.useEffect(() => {
    if (!isSupabaseConfigured) {
      setSignedInEmail(null);
      return;
    }

    const supabase = createSupabaseBrowserClient();
    if (!supabase) return;

    let active = true;
    void supabase.auth.getUser().then(({ data }) => {
      if (active) {
        setSignedInEmail(data.user?.email ?? null);
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (active) {
        setSignedInEmail(session?.user?.email ?? null);
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [isSupabaseConfigured]);

  const handleSignOut = async () => {
    const supabase = createSupabaseBrowserClient();
    if (!supabase || signingOut) return;
    setSigningOut(true);
    try {
      await supabase.auth.signOut();
      setSignedInEmail(null);
      router.push("/login");
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col lg:flex-row">
      <aside className="w-full lg:w-64 shrink-0 border-b lg:border-b-0 lg:border-r border-border bg-card flex flex-col">
        <div className="h-14 px-5 flex items-center justify-between border-b border-border">
          <Link
            href="/dashboard"
            className="flex items-center gap-2 font-semibold tracking-tight text-foreground"
          >
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <FileCheck2 className="h-4 w-4" />
            </span>
            <span>BriefReady</span>
          </Link>

          <div className="flex items-center gap-2">
            <Badge variant="secondary" className="text-[11px]">
              MVP
            </Badge>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="lg:hidden h-8 w-8"
              aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen((prev) => !prev)}
            >
              {mobileMenuOpen ? (
                <X className="h-4 w-4" />
              ) : (
                <Menu className="h-4 w-4" />
              )}
            </Button>
          </div>
        </div>

        <nav
          className={cn(
            "flex-1 px-3 py-4 space-y-6",
            mobileMenuOpen ? "block" : "hidden lg:block",
          )}
        >
          <div>
            <p className="px-3 mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Workspace
            </p>
            <ul className="space-y-1">
              {PRIMARY_NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive =
                  pathname === item.href ||
                  (item.href !== "/projects/new" &&
                    item.href !== "/dashboard" &&
                    pathname.startsWith(`${item.href}/`));

                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      className={cn(
                        "flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                        isActive
                          ? "bg-accent text-accent-foreground"
                          : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                      )}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{item.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>

          <div>
            <p className="px-3 mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Account
            </p>
            {signedInEmail ? (
              <div className="space-y-2 px-3 py-1">
                <p
                  className="text-xs font-medium text-foreground truncate"
                  title={signedInEmail}
                >
                  {signedInEmail}
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="w-full justify-start"
                  disabled={signingOut}
                  onClick={() => void handleSignOut()}
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>{signingOut ? "Signing out..." : "Sign Out"}</span>
                </Button>
              </div>
            ) : (
              <ul className="space-y-1">
                {AUTH_NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const isActive = pathname === item.href;

                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        className={cn(
                          "flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                          isActive
                            ? "bg-accent text-accent-foreground"
                            : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                        )}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        <span>{item.label}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </nav>

        <div
          className={cn(
            "p-4 border-t border-border text-xs text-muted-foreground space-y-1",
            mobileMenuOpen ? "block" : "hidden lg:block",
          )}
        >
          <div className="flex items-center justify-between">
            <span>Supabase Cloud</span>
            <Badge
              variant={isSupabaseConfigured ? "success" : "warning"}
              className="text-[10px]"
            >
              {isSupabaseConfigured ? "Configured" : "Not configured"}
            </Badge>
          </div>
          <p className="leading-relaxed">
            AI confirmation does not bypass developer approval.
          </p>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 border-b border-border bg-card px-4 sm:px-6 flex items-center justify-between gap-4">
          <p className="text-xs font-medium text-muted-foreground truncate">
            <span className="hidden sm:inline">
              BriefReady · Requirements Analysis, Clarification &amp; Readiness Shell
            </span>
            <span className="sm:hidden">BriefReady Workspace</span>
          </p>
          <div className="flex items-center gap-2 shrink-0">
            <Link
              href="/projects/new"
              className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
            >
              + New Project
            </Link>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-6xl w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
