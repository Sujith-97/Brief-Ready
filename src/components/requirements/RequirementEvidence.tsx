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
      <div className="rounded-md border border-dashed border-border bg-secondary/40 px-3 py-2 text-xs text-muted-foreground">
        No verbatim source evidence attached yet.
      </div>
    );
  }

  return (
    <div className="rounded-md border border-border bg-secondary/30">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center justify-between px-3 py-2 text-left text-xs font-medium text-foreground hover:bg-secondary/60 transition-colors"
        aria-expanded={expanded}
      >
        <span className="flex items-center gap-1.5">
          <Quote className="h-3.5 w-3.5 text-muted-foreground" />
          Source Evidence ({evidence.length})
        </span>
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
        )}
      </button>

      {expanded ? (
        <ul className="divide-y divide-border border-t border-border">
          {evidence.map((item) => (
            <li key={item.id} className="p-3 space-y-1.5 text-xs">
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
              <blockquote className="border-l-2 border-slate-300 pl-2.5 italic text-slate-700">
                &ldquo;{item.excerpt}&rdquo;
              </blockquote>
              {item.confidenceNote ? (
                <p className="text-muted-foreground">{item.confidenceNote}</p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
