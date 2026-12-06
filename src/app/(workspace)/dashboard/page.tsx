import Link from "next/link";
import { ArrowRight, PlusCircle } from "lucide-react";
import { InsightsPanel } from "@/components/dashboard/insights-panel";
import { MetricStrip } from "@/components/dashboard/metric-strip";
import { ReadinessOverview } from "@/components/dashboard/readiness-overview";
import { RecentProjectsSection } from "@/components/dashboard/recent-projects-section";
import { Button } from "@/components/ui/button";
import { loadDashboardData } from "@/lib/dashboard/load-dashboard-data";

export const dynamic = "force-dynamic";

function getGreeting(name: string | null): string {
  const hour = new Date().getHours();
  const timePrefix =
    hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

  return name ? `${timePrefix}, ${name}` : "Welcome to BriefReady";
}

export default async function DashboardPage() {
  const data = await loadDashboardData();
  const greeting = getGreeting(data.user?.name ?? null);

  return (
    <div className="space-y-6">
      {/* A. Personalized Welcome Section */}
      <section className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-[28px] font-semibold tracking-tight text-foreground">
            {greeting}
          </h1>
          <p className="text-sm text-muted-foreground">
            Here&apos;s an overview of your projects and their current readiness.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {!data.user ? (
            <Button asChild variant="outline">
              <Link href="/login">
                <span>Sign In</span>
              </Link>
            </Button>
          ) : null}
          <Button asChild size="lg">
            <Link href="/projects/new">
              <PlusCircle className="h-4 w-4" />
              <span>Create New Project</span>
            </Link>
          </Button>
        </div>
      </section>

      {data.authStatus === "unauthenticated" ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200/80 bg-indigo-50/60 px-4 py-3 text-sm">
          <p className="text-slate-700">
            Sign in to load your saved projects, requirement reviews, and readiness metrics.
          </p>
          <Link
            href="/login"
            className="inline-flex items-center gap-1 font-medium text-indigo-700 hover:underline shrink-0"
          >
            <span>Sign in to workspace</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      ) : null}

      {/* B. Project Statistics */}
      <MetricStrip stats={data.stats} />

      {/* C, D, F. Main Split Grid: Readiness + Recent Projects | AI Insights */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
        <div className="space-y-6 xl:col-span-8 min-w-0">
          <ReadinessOverview
            stats={data.stats}
            projects={data.recentProjects}
          />
          <RecentProjectsSection projects={data.recentProjects} />
        </div>

        <div className="xl:col-span-4 min-w-0">
          <InsightsPanel
            insights={data.insights}
            hasProjects={data.stats.totalProjects > 0}
          />
        </div>
      </div>
    </div>
  );
}
