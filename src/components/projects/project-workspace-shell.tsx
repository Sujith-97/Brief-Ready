"use client";

import * as React from "react";
import {
  CheckSquare,
  FileText,
  Layers,
  ListChecks,
  MessageCircleQuestion,
  ShieldCheck,
} from "lucide-react";
import { EmptyState } from "@/components/layout/empty-state";
import { ReadinessPanel } from "@/components/checklist/ReadinessPanel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { runAnalysisRequestSchema } from "@/lib/validation";

type WorkspaceTab =
  | "overview"
  | "requirements"
  | "clarifications"
  | "brief"
  | "checklist"
  | "readiness";

const TABS: {
  id: WorkspaceTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: "overview", label: "Overview & Input", icon: Layers },
  { id: "requirements", label: "Requirements & Gaps", icon: ListChecks },
  { id: "clarifications", label: "Clarifications", icon: MessageCircleQuestion },
  { id: "brief", label: "Brief", icon: FileText },
  { id: "checklist", label: "Checklist", icon: CheckSquare },
  { id: "readiness", label: "Readiness", icon: ShieldCheck },
];

function createAnalysisIdempotencyKey(): string {
  if (
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.randomUUID === "function"
  ) {
    return globalThis.crypto.randomUUID();
  }

  return `analysis-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export interface ProjectWorkspaceShellProps {
  projectId: string;
}

export function ProjectWorkspaceShell({
  projectId,
}: ProjectWorkspaceShellProps) {
  const [activeTab, setActiveTab] = React.useState<WorkspaceTab>("overview");
  const [sourceText, setSourceText] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [analysisFeedback, setAnalysisFeedback] = React.useState<{
    type: "error" | "info";
    message: string;
  } | null>(null);
  const pendingSubmissionRef = React.useRef<{
    signature: string;
    idempotencyKey: string;
  } | null>(null);

  const handleRunAnalysis = async () => {
    setAnalysisFeedback(null);

    const parsed = runAnalysisRequestSchema.safeParse({
      projectId,
      sourceText,
      sourceLabel: "Workspace Input",
      sourceType: "document",
      reanalysisMode: "append",
    });

    if (!parsed.success) {
      setAnalysisFeedback({
        type: "error",
        message:
          parsed.error.issues[0]?.message ??
          "Provide a valid project ID and at least 20 characters of brief material.",
      });
      return;
    }

    const submissionSignature = JSON.stringify(parsed.data);
    if (
      !pendingSubmissionRef.current ||
      pendingSubmissionRef.current.signature !== submissionSignature
    ) {
      pendingSubmissionRef.current = {
        signature: submissionSignature,
        idempotencyKey: createAnalysisIdempotencyKey(),
      };
    }

    const idempotencyKey = pendingSubmissionRef.current.idempotencyKey;

    setSubmitting(true);
    try {
      const response = await fetch("/api/analysis", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify(parsed.data),
      });

      if (response.ok) {
        pendingSubmissionRef.current = null;
      }

      const payload = (await response.json()) as {
        error?: {
          message?: string;
          details?: { issues?: Array<{ message?: string }> };
        };
      };

      const specificIssue = payload.error?.details?.issues?.[0]?.message;
      setAnalysisFeedback({
        type: response.status === 501 ? "info" : "error",
        message:
          specificIssue ??
          payload.error?.message ??
          `Analysis endpoint returned HTTP ${response.status}.`,
      });
    } catch {
      setAnalysisFeedback({
        type: "error",
        message: "Failed to reach /api/analysis.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <Button
              key={tab.id}
              type="button"
              size="sm"
              variant={isActive ? "default" : "ghost"}
              onClick={() => setActiveTab(tab.id)}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
            </Button>
          );
        })}
      </div>

      {activeTab === "overview" ? (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>Source Material Input</CardTitle>
                <Badge variant="outline" className="font-mono text-[11px] break-all">
                  {projectId}
                </Badge>
              </div>
              <CardDescription>
                Paste discovery notes or client specs to trigger Gemini
                extraction via <code className="font-mono text-xs">/api/analysis</code>.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <Textarea
                value={sourceText}
                onChange={(e) => setSourceText(e.target.value)}
                placeholder="Paste at least 20 characters of raw project notes or client transcripts..."
                className="min-h-40"
              />
              {analysisFeedback ? (
                <p
                  role="status"
                  className={`rounded-md border px-3 py-2 text-xs ${
                    analysisFeedback.type === "error"
                      ? "border-red-200 bg-red-50 text-red-800"
                      : "border-blue-200 bg-blue-50 text-blue-800"
                  }`}
                >
                  {analysisFeedback.message}
                </p>
              ) : null}
              <Button
                type="button"
                disabled={submitting}
                onClick={() => void handleRunAnalysis()}
              >
                {submitting ? "Checking..." : "Run Starter Analysis Check"}
              </Button>
            </CardContent>
          </Card>

          <ReadinessPanel assessment={null} />
        </div>
      ) : null}

      {activeTab === "requirements" ? (
        <EmptyState
          icon={ListChecks}
          title="No requirements extracted for this project"
          description="Confirmed requirements, unclear items, and separate missing decisions will appear here after analysis runs. Remember: AI Confirmed still requires developer approval."
        />
      ) : null}

      {activeTab === "clarifications" ? (
        <EmptyState
          icon={MessageCircleQuestion}
          title="No clarification questions yet"
          description="Questions generated from unclear requirements or missing decisions will appear here. Incoming stakeholder responses enter pending_review until a developer reviews them."
        />
      ) : null}

      {activeTab === "brief" ? (
        <EmptyState
          icon={FileText}
          title="No requirement brief generated yet"
          description="Generate a structured requirement brief once developers approve core requirements."
        />
      ) : null}

      {activeTab === "checklist" ? (
        <EmptyState
          icon={CheckSquare}
          title="No checklist tasks created yet"
          description="Only developer-approved requirements can be converted into implementation checklist tasks."
        />
      ) : null}

      {activeTab === "readiness" ? <ReadinessPanel assessment={null} /> : null}
    </div>
  );
}
