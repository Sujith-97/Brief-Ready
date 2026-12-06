"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  FolderPlus,
  Loader2,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { createProjectInputSchema } from "@/lib/validation";

interface FieldErrors {
  name?: string;
  clientName?: string;
  summary?: string;
  rawInputText?: string;
}

export function ProjectForm() {
  const router = useRouter();
  const [name, setName] = React.useState("");
  const [clientName, setClientName] = React.useState("");
  const [summary, setSummary] = React.useState("");
  const [rawInputText, setRawInputText] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [fieldErrors, setFieldErrors] = React.useState<FieldErrors>({});
  const [feedback, setFeedback] = React.useState<{
    type: "error" | "success";
    message: string;
  } | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting) return;

    setFeedback(null);
    setFieldErrors({});

    const parsed = createProjectInputSchema.safeParse({
      name,
      clientName: clientName.trim() || null,
      summary,
      rawInputText,
    });

    if (!parsed.success) {
      const nextErrors: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (key === "name" && !nextErrors.name) {
          nextErrors.name = "Please enter a project name (up to 140 characters).";
        } else if (key === "clientName" && !nextErrors.clientName) {
          nextErrors.clientName = issue.message;
        } else if (key === "summary" && !nextErrors.summary) {
          nextErrors.summary = issue.message;
        } else if (key === "rawInputText" && !nextErrors.rawInputText) {
          nextErrors.rawInputText = issue.message;
        }
      }
      setFieldErrors(nextErrors);
      setFeedback({
        type: "error",
        message:
          parsed.error.issues[0]?.message ??
          "Please review the highlighted fields before continuing.",
      });
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });

      const payload = (await response.json()) as {
        ok: boolean;
        data?: { project?: { id: string } };
        error?: {
          code?: string;
          message?: string;
          details?: { issues?: Array<{ message?: string }> };
        };
      };

      if (!response.ok || !payload.ok) {
        const specificIssue = payload.error?.details?.issues?.[0]?.message;
        setFeedback({
          type: "error",
          message:
            specificIssue ??
            payload.error?.message ??
            "Unable to create project right now. Please try again.",
        });
        return;
      }

      const createdId = payload.data?.project?.id;
      setFeedback({
        type: "success",
        message: "Project created. Opening workspace...",
      });

      if (createdId) {
        router.push(`/projects/${createdId}`);
        router.refresh();
      } else {
        router.push("/projects");
        router.refresh();
      }
    } catch {
      setFeedback({
        type: "error",
        message: "Unable to reach the server. Please check your connection and try again.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      noValidate
      className="max-w-3xl space-y-6"
    >
      {/* Section 1: Project Details */}
      <Card>
        <CardHeader className="pb-4">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
              <FileText className="h-4 w-4" />
            </span>
            <div>
              <CardTitle className="text-base">Project Details</CardTitle>
              <CardDescription>
                Basic information to identify and organize this project.
              </CardDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="project-name">
                Project Name <span className="text-red-600">*</span>
              </Label>
              <Input
                id="project-name"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (fieldErrors.name) {
                    setFieldErrors((prev) => ({ ...prev, name: undefined }));
                  }
                }}
                placeholder="e.g., Acme Client Portal"
                aria-invalid={Boolean(fieldErrors.name)}
                required
              />
              {fieldErrors.name ? (
                <p className="text-xs text-red-600">{fieldErrors.name}</p>
              ) : null}
            </div>

            <div className="space-y-2">
              <Label htmlFor="client-name">Client / Stakeholder</Label>
              <Input
                id="client-name"
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="e.g., Acme Corp"
                aria-invalid={Boolean(fieldErrors.clientName)}
              />
              {fieldErrors.clientName ? (
                <p className="text-xs text-red-600">{fieldErrors.clientName}</p>
              ) : null}
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="project-summary">Project Description</Label>
            <Input
              id="project-summary"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="Brief summary of project scope and goals"
              aria-invalid={Boolean(fieldErrors.summary)}
            />
            {fieldErrors.summary ? (
              <p className="text-xs text-red-600">{fieldErrors.summary}</p>
            ) : null}
          </div>
        </CardContent>
      </Card>

      {/* Section 2: Client Requirements */}
      <Card>
        <CardHeader className="pb-4">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-violet-50 text-violet-600">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <CardTitle className="text-base">Client Requirements</CardTitle>
              <CardDescription>
                BriefReady uses these instructions to identify project requirements and missing information.
              </CardDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-3">
          <Label htmlFor="raw-input" className="sr-only">
            Client Requirements
          </Label>
          <Textarea
            id="raw-input"
            value={rawInputText}
            onChange={(e) => setRawInputText(e.target.value)}
            placeholder="Paste your client's project requirements here. Include the expected functionality, objectives, features and any other relevant details."
            className="min-h-52 leading-relaxed"
            aria-invalid={Boolean(fieldErrors.rawInputText)}
          />
          {fieldErrors.rawInputText ? (
            <p className="text-xs text-red-600">{fieldErrors.rawInputText}</p>
          ) : null}
          <p className="text-xs text-muted-foreground">
            You can also add or analyze additional notes after opening the project workspace.
          </p>
        </CardContent>
      </Card>

      {/* Feedback Banner */}
      {feedback ? (
        <div
          role="status"
          className={`flex items-start gap-2.5 rounded-xl border p-3.5 text-sm ${
            feedback.type === "error"
              ? "border-red-200 bg-red-50 text-red-800"
              : "border-emerald-200 bg-emerald-50 text-emerald-800"
          }`}
        >
          {feedback.type === "error" ? (
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
          )}
          <span>{feedback.message}</span>
        </div>
      ) : null}

      {/* Section 3: Form Actions */}
      <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
        <Button asChild type="button" variant="outline" disabled={submitting}>
          <Link href="/projects">Cancel</Link>
        </Button>
        <Button type="submit" disabled={submitting}>
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Creating Project...</span>
            </>
          ) : (
            <>
              <FolderPlus className="h-4 w-4" />
              <span>Create Project</span>
            </>
          )}
        </Button>
      </div>
    </form>
  );
}
