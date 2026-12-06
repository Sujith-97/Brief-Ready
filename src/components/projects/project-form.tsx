"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, FolderPlus } from "lucide-react";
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
  const [feedback, setFeedback] = React.useState<{
    type: "error" | "info";
    message: string;
  } | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFeedback(null);

    const parsed = createProjectInputSchema.safeParse({
      name,
      clientName: clientName.trim() || null,
      summary,
      rawInputText,
    });

    if (!parsed.success) {
      setFeedback({
        type: "error",
        message: parsed.error.issues[0]?.message ?? "Please check the required fields.",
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
            "Unable to create project right now.",
        });
        return;
      }

      const createdId = payload.data?.project?.id;
      if (createdId) {
        router.push(`/projects/${createdId}`);
        router.refresh();
        return;
      }

      setFeedback({
        type: "info",
        message: "Project created successfully.",
      });
    } catch {
      setFeedback({
        type: "error",
        message: "Network error while creating the project. Please try again.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card className="max-w-3xl">
      <form onSubmit={(e) => void handleSubmit(e)}>
        <CardHeader>
          <CardTitle>Project Details</CardTitle>
          <CardDescription>
            Provide a project title and paste any discovery notes or client specifications.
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
                placeholder="e.g., Acme Client Portal"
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
              className="min-h-40"
            />
          </div>

          {feedback ? (
            <div
              role="status"
              className={`flex items-start gap-2 rounded-lg border p-3 text-xs ${
                feedback.type === "error"
                  ? "border-red-200 bg-red-50 text-red-800"
                  : "border-indigo-200 bg-indigo-50 text-indigo-800"
              }`}
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{feedback.message}</span>
            </div>
          ) : null}
        </CardContent>

        <CardFooter className="border-t border-border pt-4 justify-end">
          <Button type="submit" disabled={submitting}>
            <FolderPlus className="h-4 w-4" />
            <span>{submitting ? "Creating..." : "Create Project"}</span>
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}
