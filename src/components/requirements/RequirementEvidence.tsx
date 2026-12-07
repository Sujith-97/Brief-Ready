"use client";

import * as React from "react";
import { ChevronDown, ChevronRight, Quote } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { SourceEvidence } from "@/types";

export interface RequirementEvidenceProps {
  evidence: SourceEvidence[];
  defaultExpanded?: boolean;
}

export function RequirementEvidence({
  evidence,
  defaultExpanded = false,
}: RequirementEvidenceProps) {
  const [expanded, setExpanded] = React.useState(defaultExpanded);

  if (evidence.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-border bg-slate-50/70 px-3.5 py-2.5 text-xs text-muted-foreground">
        No supporting source evidence attached yet.
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-border bg-card overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-medium text-foreground hover:bg-slate-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring cursor-pointer"
        aria-expanded={expanded}
      >
        <span className="flex items-center gap-1.5">
          <Quote className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
          <span>Source Evidence ({evidence.length})</span>
        </span>
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
        )}
      </button>

      {expanded ? (
        <ul className="divide-y divide-border border-t border-border">
          {evidence.map((item) => (
            <li key={item.id} className="p-3.5 space-y-1.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className="text-[10px] uppercase">
                  {item.sourceType}
                </Badge>
                <span className="font-medium text-foreground">
                  {item.sourceLabel}
                </span>
                {item.locationHint ? (
                  <span className="text-muted-foreground">
                    · {item.locationHint}
                  </span>
                ) : null}
              </div>
              <blockquote className="border-l-2 border-indigo-200 pl-2.5 italic text-slate-700 leading-relaxed">
                &ldquo;{item.excerpt}&rdquo;
              </blockquote>
              {item.confidenceNote ? (
                <p className="text-muted-foreground leading-relaxed">
                  {item.confidenceNote}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
