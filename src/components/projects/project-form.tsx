"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowRight, FolderPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { createProjectInputSchema } from "@/lib/validation";

export function ProjectForm() {
  const router = useRouter();
  const [name, setName] = React.useState("");
  const [clientName, setClientName] = React.useState("");
  const [summary, setSummary] = React.useState("");
  const [rawInputText, setRawInputText] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [createdProjectId, setCreatedProjectId] = React.useState<string | null>(
    null,
  );
  const [feedback, setFeedback] = React.useState<{
    type: "error" | "info";
    message: string;
  } | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFeedback(null);
    setCreatedProjectId(null);

    const parsed = createProjectInputSchema.safeParse({
      name,
      clientName: clientName.trim() || null,
      summary,
      rawInputText,
    });

    if (!parsed.success) {
      setFeedback({
        type: "error",
        message: parsed.error.issues[0]?.message ?? "Check required fields.",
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
        data?: { project?: { id: string; name: string } };
        error?: {
          code?: string;
          message?: string;
          details?: { issues?: Array<{ message?: string }> };
        };
      };

      if (!response.ok || !payload.ok || !payload.data?.project) {
        const specificIssue = payload.error?.details?.issues?.[0]?.message;
        setFeedback({
          type: response.status === 501 ? "info" : "error",
          message:
            specificIssue ??
            payload.error?.message ??
            `Request returned HTTP ${response.status}.`,
        });
        return;
      }

      const projectId = payload.data.project.id;
      setCreatedProjectId(projectId);
      setFeedback({
        type: "info",
        message: "Project created.",
      });
      router.push(`/projects/${projectId}`);
      router.refresh();
    } catch {
      setFeedback({
        type: "error",
        message: "Unable to reach /api/projects.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card>
      <form onSubmit={(e) => void handleSubmit(e)}>
        <CardHeader>
          <CardTitle>Create Project Workspace</CardTitle>
          <CardDescription>
            Validated client-side and server-side with Zod before calling{" "}
            <code className="font-mono text-xs">/api/projects</code>.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="project-name">Project Name</Label>
              <Input
                id="project-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Acme Client Portal Round 2"
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="client-name">Client / Stakeholder (Optional)</Label>
              <Input
                id="client-name"
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="e.g., Acme Corp"
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="project-summary">Short Summary</Label>
            <Input
              id="project-summary"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="High-level objective or scope note"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="raw-input">Discovery Notes / Client Brief</Label>
            <Textarea
              id="raw-input"
              value={rawInputText}
              onChange={(e) => setRawInputText(e.target.value)}
              placeholder="Paste discovery call transcripts, emails, or client requirements..."
              className="min-h-36"
            />
          </div>

          {feedback ? (
            <div
              role="status"
              className={`flex items-start gap-2 rounded-md border p-3 text-xs ${
                feedback.type === "error"
                  ? "border-red-200 bg-red-50 text-red-800"
                  : "border-blue-200 bg-blue-50 text-blue-800"
              }`}
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <div className="flex flex-wrap items-center gap-3">
                <span>{feedback.message}</span>
                {createdProjectId ? (
                  <Link
                    href={`/projects/${createdProjectId}`}
                    className="inline-flex items-center gap-1 font-medium underline underline-offset-2"
                  >
                    <span>Open Project Workspace</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                ) : null}
              </div>
            </div>
          ) : null}
        </CardContent>

        <CardFooter className="border-t border-border pt-4 justify-end">
          <Button type="submit" disabled={submitting}>
            <FolderPlus className="h-4 w-4" />
            <span>{submitting ? "Submitting..." : "Create Project"}</span>
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}
