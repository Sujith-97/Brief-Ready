"use client";

import * as React from "react";
import { AlertTriangle, Pencil, Save, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { BriefSectionData } from "@/types";

export interface BriefSectionProps {
  section: BriefSectionData;
  editable?: boolean;
  busy?: boolean;
  requirementCodeById?: Record<string, string>;
  onSave?: (
    sectionId: string,
    nextContent: string,
    nextTitle?: string,
  ) => void | Promise<void>;
}

export function BriefSection({
  section,
  editable = true,
  busy = false,
  requirementCodeById,
  onSave,
}: BriefSectionProps) {
  const [isEditing, setIsEditing] = React.useState(false);
  const [draftTitle, setDraftTitle] = React.useState(section.title);
  const [draftContent, setDraftContent] = React.useState(section.content);
  const [validationError, setValidationError] = React.useState<string | null>(
    null,
  );

  React.useEffect(() => {
    setDraftTitle(section.title);
    setDraftContent(section.content);
    setValidationError(null);
  }, [section.content, section.title]);

  const isUnresolvedSection = section.key === "open_questions";

  const handleSave = async () => {
    const trimmedTitle = draftTitle.trim();
    if (!trimmedTitle) {
      setValidationError("Section title cannot be empty.");
      return;
    }
    if (draftContent.length > 20000) {
      setValidationError("Section content must be 20,000 characters or fewer.");
      return;
    }

    setValidationError(null);
    await onSave?.(
      section.id,
      draftContent,
      trimmedTitle !== section.title ? trimmedTitle : undefined,
    );
    setIsEditing(false);
  };

  return (
    <Card className={isUnresolvedSection ? "border-amber-200/90" : undefined}>
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0 pb-3">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant={isUnresolvedSection ? "warning" : "outline"}
              className="text-[10px] uppercase"
            >
              {section.key.replaceAll("_", " ")}
            </Badge>
            {isUnresolvedSection ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700">
                <AlertTriangle className="h-3 w-3" />
                <span>Not Confirmed Scope</span>
              </span>
            ) : (
              <span className="text-xs text-muted-foreground">
                {section.sourceRequirementIds.length} approved req(s)
              </span>
            )}
          </div>
          {isEditing ? null : <CardTitle>{section.title}</CardTitle>}

          {section.sourceRequirementIds.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1 pt-0.5">
              {section.sourceRequirementIds.map((reqId) => (
                <Badge
                  key={reqId}
                  variant="secondary"
                  className="text-[10px] font-mono"
                >
                  {requirementCodeById?.[reqId] ?? reqId.slice(0, 8)}
                </Badge>
              ))}
            </div>
          ) : null}
        </div>

        {editable && onSave ? (
          isEditing ? (
            <div className="flex items-center gap-1.5 shrink-0">
              <Button
                type="button"
                size="sm"
                disabled={busy}
                onClick={() => void handleSave()}
              >
                <Save className="h-3.5 w-3.5" />
                <span>{busy ? "Saving..." : "Save"}</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setDraftTitle(section.title);
                  setDraftContent(section.content);
                  setValidationError(null);
                  setIsEditing(false);
                }}
              >
                <X className="h-3.5 w-3.5" />
                <span>Cancel</span>
              </Button>
            </div>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setValidationError(null);
                setIsEditing(true);
              }}
            >
              <Pencil className="h-3.5 w-3.5" />
              <span>Edit</span>
            </Button>
          )
        ) : null}
      </CardHeader>

      <CardContent className="space-y-3">
        {isEditing ? (
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor={`brief-title-${section.id}`} className="text-xs">
                Section Title
              </Label>
              <Input
                id={`brief-title-${section.id}`}
                value={draftTitle}
                maxLength={160}
                onChange={(event) => setDraftTitle(event.target.value)}
                className="h-8 text-sm font-medium"
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor={`brief-content-${section.id}`} className="text-xs">
                Section Content
              </Label>
              <Textarea
                id={`brief-content-${section.id}`}
                value={draftContent}
                maxLength={20000}
                onChange={(event) => setDraftContent(event.target.value)}
                className="min-h-36 text-sm font-mono/sans"
              />
            </div>

            {validationError ? (
              <p className="text-xs text-destructive">{validationError}</p>
            ) : null}
          </div>
        ) : section.content.trim() ? (
          <div className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700">
            {section.content}
          </div>
        ) : (
          <p className="text-sm italic text-muted-foreground">
            Section content has not been documented yet.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
