"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  CheckCircle2,
  ChevronRight,
  ChevronsUpDown,
  FolderKanban,
  Layers,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  MessageCircleQuestion,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  PlusCircle,
  Search,
  Settings,
  User as UserIcon,
  UserPlus,
  X,
} from "lucide-react";
import { BrandLogo } from "@/components/layout/brand-logo";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import type { UserProfileSummary } from "@/lib/auth/user-profile";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

interface NavItem {
  id: string;
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  match: (pathname: string, view: string | null) => boolean;
}

const PRIMARY_NAV_ITEMS: NavItem[] = [
  {
    id: "dashboard",
    href: "/dashboard",
    label: "Dashboard",
    icon: LayoutDashboard,
    match: (pathname) => pathname === "/dashboard",
  },
  {
    id: "projects",
    href: "/projects",
    label: "Projects",
    icon: FolderKanban,
    match: (pathname) =>
      pathname.startsWith("/projects/") && pathname !== "/projects/new",
  },
  {
    id: "new-project",
    href: "/projects/new",
    label: "Create New Project",
    icon: PlusCircle,
    match: (pathname) => pathname === "/projects/new",
  },
];

const WORKSPACE_NAV_ITEMS: NavItem[] = [
  {
    id: "all-projects",
    href: "/projects",
    label: "All Projects",
    icon: Layers,
    match: (pathname, view) => pathname === "/projects" && !view,
  },
  {
    id: "active-projects",
    href: "/projects?view=active",
    label: "Active Projects",
    icon: FolderKanban,
    match: (pathname, view) => pathname === "/projects" && view === "active",
  },
  {
    id: "completed-projects",
    href: "/projects?view=completed",
    label: "Completed Projects",
    icon: CheckCircle2,
    match: (pathname, view) => pathname === "/projects" && view === "completed",
  },
  {
    id: "clarifications",
    href: "/clarifications",
    label: "Clarifications",
    icon: MessageCircleQuestion,
    match: (pathname) => pathname.startsWith("/clarifications"),
  },
];

interface BreadcrumbSegment {
  label: string;
  href?: string;
}

function getBreadcrumbs(
  pathname: string,
  view: string | null,
): BreadcrumbSegment[] {
  if (pathname === "/dashboard") {
    return [{ label: "Dashboard" }];
  }

  if (pathname === "/projects/new") {
    return [
      { label: "Projects", href: "/projects" },
      { label: "Create New Project" },
    ];
  }

  if (pathname === "/projects") {
    if (view === "active") {
      return [
        { label: "Projects", href: "/projects" },
        { label: "Active Projects" },
      ];
    }
    if (view === "completed") {
      return [
        { label: "Projects", href: "/projects" },
        { label: "Completed Projects" },
      ];
    }
    return [{ label: "Projects" }];
  }

  if (pathname.startsWith("/projects/")) {
    return [
      { label: "Projects", href: "/projects" },
      { label: "Project Workspace" },
    ];
  }

  if (pathname.startsWith("/clarifications")) {
    return [{ label: "Clarifications" }];
  }

  if (pathname.startsWith("/settings")) {
    return [{ label: "Account Settings" }];
  }

  return [{ label: "Workspace" }];
}

function SidebarNavContent({
  collapsed,
  onNavigate,
}: {
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const currentView = searchParams.get("view");

  const renderNavGroup = (title: string | null, items: NavItem[]) => (
    <div className="space-y-1">
      {title && !collapsed ? (
        <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/80">
          {title}
        </p>
      ) : null}
      {title && collapsed ? <div className="mx-3 my-2 h-px bg-border" /> : null}
      <ul className="space-y-0.5">
        {items.map((item) => {
          const Icon = item.icon;
          const isActive = item.match(pathname, currentView);

          const linkEl = (
            <Link
              href={item.href}
              onClick={onNavigate}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "group flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-all duration-150",
                collapsed && "justify-center px-2",
                isActive
                  ? "bg-accent text-accent-foreground shadow-2xs"
                  : "text-slate-600 hover:bg-slate-100/90 hover:text-foreground",
              )}
            >
              <Icon
                className={cn(
                  "h-4 w-4 shrink-0 transition-colors",
                  isActive
                    ? "text-primary"
                    : "text-slate-400 group-hover:text-slate-700",
                )}
              />
              {!collapsed ? <span className="truncate">{item.label}</span> : null}
            </Link>
          );

          return (
            <li key={item.id}>
              {collapsed ? (
                <Tooltip content={item.label} side="right" className="w-full">
                  {linkEl}
                </Tooltip>
              ) : (
                linkEl
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );

  return (
    <nav aria-label="Primary Navigation" className="flex-1 space-y-6 px-3 py-4 overflow-y-auto">
      {renderNavGroup(null, PRIMARY_NAV_ITEMS)}
      {renderNavGroup("Workspace", WORKSPACE_NAV_ITEMS)}
    </nav>
  );
}

function HeaderBreadcrumbs() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const view = searchParams.get("view");
  const segments = getBreadcrumbs(pathname, view);

  return (
    <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-sm min-w-0">
      <Link
        href="/dashboard"
        className="hidden sm:inline text-muted-foreground hover:text-foreground transition-colors truncate"
      >
        BriefReady
      </Link>
      {segments.map((segment, index) => (
        <React.Fragment key={`${segment.label}-${index}`}>
          <ChevronRight className="hidden sm:inline h-3.5 w-3.5 shrink-0 text-slate-300" />
          {segment.href ? (
            <Link
              href={segment.href}
              className="text-muted-foreground hover:text-foreground transition-colors truncate"
            >
              {segment.label}
            </Link>
          ) : (
            <span className="font-medium text-foreground truncate">
              {segment.label}
            </span>
          )}
        </React.Fragment>
      ))}
    </nav>
  );
}

function HeaderSearchForm() {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlQuery = pathname === "/projects" ? (searchParams.get("q") ?? "") : "";
  const [searchQuery, setSearchQuery] = React.useState(urlQuery);

  React.useEffect(() => {
    setSearchQuery(urlQuery);
  }, [urlQuery]);

  const handleSearchSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = searchQuery.trim();
    if (trimmed) {
      router.push(`/projects?q=${encodeURIComponent(trimmed)}`);
    } else {
      router.push("/projects");
    }
  };

  return (
    <form
      onSubmit={handleSearchSubmit}
      className="hidden md:flex items-center relative"
      role="search"
    >
      <Search
        className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted-foreground"
        aria-hidden="true"
      />
      <input
        type="search"
        value={searchQuery}
        onChange={(e) => setSearchQuery(e.target.value)}
        placeholder="Search projects..."
        aria-label="Search projects"
        className="h-8 w-48 lg:w-60 rounded-md border border-border bg-slate-50/80 pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground transition-colors focus:border-primary focus:bg-card focus:outline-none focus:ring-2 focus:ring-ring/20"
      />
    </form>
  );
}

export interface AppShellProps {
  children: React.ReactNode;
  user?: UserProfileSummary | null;
}

export function AppShell({ children, user = null }: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = React.useState(false);
  const [signingOut, setSigningOut] = React.useState(false);

  React.useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  React.useEffect(() => {
    if (!mobileMenuOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [mobileMenuOpen]);

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      const supabase = createSupabaseBrowserClient();
      if (supabase) {
        await supabase.auth.signOut();
      }
      router.push("/login");
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  };

  const renderProfileFooter = (collapsed: boolean) => (
    <div className="border-t border-border p-3">
      <DropdownMenu className="w-full">
        <DropdownMenuTrigger
          aria-label="Account menu"
          className={cn(
            "flex w-full items-center gap-2.5 rounded-lg p-2 text-left transition-colors hover:bg-slate-100/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 cursor-pointer",
            collapsed && "justify-center p-1.5",
          )}
        >
          <Avatar
            initials={user?.initials ?? "GU"}
            size="md"
            className={cn(
              !user && "bg-slate-100 text-slate-600 ring-slate-200",
            )}
          />
          {!collapsed ? (
            <>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-foreground leading-tight">
                  {user ? user.name : "Guest Session"}
                </p>
                <p className="truncate text-xs text-muted-foreground leading-tight mt-0.5">
                  {user ? user.role || user.email : "Sign in to sync"}
                </p>
              </div>
              <ChevronsUpDown className="h-4 w-4 shrink-0 text-muted-foreground" />
            </>
          ) : null}
        </DropdownMenuTrigger>

        <DropdownMenuContent
          side="top"
          align="start"
          className="w-60"
        >
          {user ? (
            <>
              <DropdownMenuLabel className="space-y-0.5">
                <p className="truncate text-sm font-medium text-foreground">
                  {user.name}
                </p>
                <p className="truncate text-xs font-normal text-muted-foreground">
                  {user.email}
                </p>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => router.push("/settings#profile")}>
                <UserIcon className="h-4 w-4 text-muted-foreground" />
                <span>My Profile</span>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => router.push("/settings")}>
                <Settings className="h-4 w-4 text-muted-foreground" />
                <span>Account Settings</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                destructive
                disabled={signingOut}
                onClick={() => void handleSignOut()}
              >
                <LogOut className="h-4 w-4" />
                <span>{signingOut ? "Signing out..." : "Sign Out"}</span>
              </DropdownMenuItem>
            </>
          ) : (
            <>
              <DropdownMenuLabel>Account</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => router.push("/login")}>
                <LogIn className="h-4 w-4 text-muted-foreground" />
                <span>Sign In</span>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => router.push("/signup")}>
                <UserPlus className="h-4 w-4 text-muted-foreground" />
                <span>Create Account</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => router.push("/settings")}>
                <Settings className="h-4 w-4 text-muted-foreground" />
                <span>Account Settings</span>
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );

  return (
    <div className="min-h-screen bg-background text-foreground flex">
      {/* Mobile navigation drawer */}
      {mobileMenuOpen ? (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile Navigation"
        >
          <div
            className="fixed inset-0 bg-slate-900/35 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 flex w-72 max-w-[85vw] flex-col border-r border-border bg-card shadow-xl">
            <div className="flex h-14 items-center justify-between border-b border-border px-4">
              <BrandLogo />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Close navigation menu"
                onClick={() => setMobileMenuOpen(false)}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <React.Suspense fallback={<div className="flex-1 p-4" />}>
              <SidebarNavContent
                collapsed={false}
                onNavigate={() => setMobileMenuOpen(false)}
              />
            </React.Suspense>
            {renderProfileFooter(false)}
          </aside>
        </div>
      ) : null}

      {/* Persistent desktop sidebar */}
      <aside
        className={cn(
          "hidden lg:flex lg:flex-col lg:shrink-0 lg:sticky lg:top-0 lg:h-screen border-r border-border bg-card transition-[width] duration-200 print:hidden",
          sidebarCollapsed ? "lg:w-[68px]" : "lg:w-64",
        )}
      >
        <div
          className={cn(
            "flex h-14 items-center border-b border-border px-4",
            sidebarCollapsed ? "justify-center px-2" : "justify-between",
          )}
        >
          <BrandLogo compact={sidebarCollapsed} />
          {!sidebarCollapsed ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-8 w-8 text-muted-foreground"
              aria-label="Collapse sidebar"
              onClick={() => setSidebarCollapsed(true)}
            >
              <PanelLeftClose className="h-4 w-4" />
            </Button>
          ) : null}
        </div>

        <React.Suspense fallback={<div className="flex-1 p-4" />}>
          <SidebarNavContent collapsed={sidebarCollapsed} />
        </React.Suspense>

        {renderProfileFooter(sidebarCollapsed)}
      </aside>

      {/* Main content column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-border bg-card/95 backdrop-blur-xs px-4 sm:px-6 lg:px-8 print:hidden">
          <div className="flex items-center gap-2.5 min-w-0">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="lg:hidden h-8 w-8 shrink-0"
              aria-label="Open navigation menu"
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen(true)}
            >
              <Menu className="h-4 w-4" />
            </Button>

            {sidebarCollapsed ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="hidden lg:inline-flex h-8 w-8 shrink-0 text-muted-foreground"
                aria-label="Expand sidebar"
                onClick={() => setSidebarCollapsed(false)}
              >
                <PanelLeftOpen className="h-4 w-4" />
              </Button>
            ) : null}

            <React.Suspense
              fallback={
                <span className="text-sm font-medium text-foreground">
                  BriefReady
                </span>
              }
            >
              <HeaderBreadcrumbs />
            </React.Suspense>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <React.Suspense fallback={null}>
              <HeaderSearchForm />
            </React.Suspense>

            <Button asChild size="sm" className="hidden sm:inline-flex">
              <Link href="/projects/new">
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>New Project</span>
              </Link>
            </Button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8">
          {children}
        </main>
      </div>
    </div>
  );
}
