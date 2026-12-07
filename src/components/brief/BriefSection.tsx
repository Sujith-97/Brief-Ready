"use client";

import * as React from "react";
import { Loader2, Pencil, Save, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import type { BriefSectionData } from "@/types";

export interface BriefSectionProps {
  section: BriefSectionData;
  editable?: boolean;
  onSave?: (sectionId: string, nextContent: string) => void | Promise<void>;
}

export function BriefSection({
  section,
  editable = true,
  onSave,
}: BriefSectionProps) {
  const [isEditing, setIsEditing] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [draftContent, setDraftContent] = React.useState(section.content);

  React.useEffect(() => {
    setDraftContent(section.content);
  }, [section.content]);

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await onSave?.(section.id, draftContent);
      setIsEditing(false);
    } finally {
      setSaving(false);
    }
  };

  const reqCount = section.sourceRequirementIds.length;

  return (
    <Card className="shadow-none">
      <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between space-y-0 pb-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="text-[10px] uppercase">
              {section.key.replaceAll("_", " ")}
            </Badge>
            <span className="text-xs text-muted-foreground">
              {reqCount} approved requirement{reqCount === 1 ? "" : "s"}
            </span>
          </div>
          <CardTitle className="text-base">{section.title}</CardTitle>
        </div>

        {editable && onSave ? (
          isEditing ? (
            <div className="flex items-center gap-1.5 shrink-0 print:hidden">
              <Button
                type="button"
                size="sm"
                disabled={saving}
                onClick={() => void handleSave()}
              >
                {saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Save className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{saving ? "Saving..." : "Save"}</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={saving}
                onClick={() => {
                  setDraftContent(section.content);
                  setIsEditing(false);
                }}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Cancel</span>
              </Button>
            </div>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="shrink-0 print:hidden"
              onClick={() => setIsEditing(true)}
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Edit</span>
            </Button>
          )
        ) : null}
      </CardHeader>

      <CardContent>
        {isEditing ? (
          <Textarea
            aria-label={`Edit ${section.title}`}
            value={draftContent}
            disabled={saving}
            onChange={(event) => setDraftContent(event.target.value)}
            className="min-h-32 text-sm leading-relaxed"
          />
        ) : section.content.trim() ? (
          <div className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700">
            {section.content}
          </div>
        ) : (
          <p className="text-sm italic text-muted-foreground">
            Section content has not been generated yet.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
