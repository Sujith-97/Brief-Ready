import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Sparkles,
} from "lucide-react";
import type { DashboardInsight } from "@/lib/dashboard/load-dashboard-data";
import { cn } from "@/lib/utils";

const INSIGHT_STYLES: Record<
  DashboardInsight["severity"],
  {
    icon: React.ComponentType<{ className?: string }>;
    badgeBg: string;
    borderAccent: string;
  }
> = {
  warning: {
    icon: AlertCircle,
    badgeBg: "bg-amber-50 text-amber-600",
    borderAccent: "border-l-amber-500",
  },
  info: {
    icon: Sparkles,
    badgeBg: "bg-indigo-50 text-indigo-600",
    borderAccent: "border-l-indigo-500",
  },
  success: {
    icon: CheckCircle2,
    badgeBg: "bg-emerald-50 text-emerald-600",
    borderAccent: "border-l-emerald-500",
  },
};

export function InsightsPanel({
  insights,
  hasProjects,
}: {
  insights: DashboardInsight[];
  hasProjects: boolean;
}) {
  return (
    <aside
      aria-labelledby="ai-insights-heading"
      className="rounded-xl border border-border bg-card shadow-xs flex flex-col"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-5 py-4">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-50 to-violet-50 text-indigo-600 ring-1 ring-inset ring-indigo-100">
            <Sparkles className="h-4 w-4" />
          </span>
          <div>
            <h2
              id="ai-insights-heading"
              className="text-base font-semibold text-foreground"
            >
              AI Insights &amp; Attention
            </h2>
            <p className="text-xs text-muted-foreground">
              Items that need review before build
            </p>
          </div>
        </div>
      </div>

      <div className="flex-1 p-5">
        {insights.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-slate-50/70 p-5 text-center space-y-2">
            <p className="text-sm font-medium text-foreground">
              {hasProjects
                ? "All tracked items look clear"
                : "No active insights yet"}
            </p>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {hasProjects
                ? "Unresolved clarifications, missing project decisions, and pending approvals will surface here automatically."
                : "Once you create a project and run requirement analysis, BriefReady will highlight gaps, pending approvals, and readiness blockers here."}
            </p>
          </div>
        ) : (
          <ul className="space-y-3">
            {insights.map((insight) => {
              const style = INSIGHT_STYLES[insight.severity];
              const Icon = style.icon;
              return (
                <li key={insight.id}>
                  <Link
                    href={insight.href}
                    className={cn(
                      "group block rounded-lg border border-border border-l-4 p-3.5 transition-colors hover:bg-slate-50/80",
                      style.borderAccent,
                    )}
                  >
                    <div className="flex items-start gap-3">
                      <span
                        className={cn(
                          "mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md",
                          style.badgeBg,
                        )}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-semibold text-indigo-700">
                            {insight.projectName}
                          </span>
                          <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                        </div>
                        <p className="text-sm font-medium text-foreground leading-snug">
                          {insight.title}
                        </p>
                        <p className="text-xs text-muted-foreground leading-relaxed">
                          {insight.description}
                        </p>
                      </div>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="border-t border-border bg-slate-50/50 px-5 py-3.5 flex items-center justify-between text-xs">
        <span className="text-muted-foreground">Clarification queue</span>
        <Link
          href="/clarifications"
          className="font-medium text-primary hover:underline inline-flex items-center gap-1"
        >
          <span>Open queue</span>
          <ArrowRight className="h-3 w-3" />
        </Link>
      </div>
    </aside>
  );
}
