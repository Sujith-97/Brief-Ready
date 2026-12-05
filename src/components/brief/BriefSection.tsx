"use client";

import * as React from "react";
import { Pencil, Save, X } from "lucide-react";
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
  const [draftContent, setDraftContent] = React.useState(section.content);

  React.useEffect(() => {
    setDraftContent(section.content);
  }, [section.content]);

  const handleSave = async () => {
    await onSave?.(section.id, draftContent);
    setIsEditing(false);
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="text-[10px] uppercase">
              {section.key.replaceAll("_", " ")}
            </Badge>
            <span className="text-xs text-muted-foreground">
              {section.sourceRequirementIds.length} approved req(s)
            </span>
          </div>
          <CardTitle>{section.title}</CardTitle>
        </div>

        {editable && onSave ? (
          isEditing ? (
            <div className="flex items-center gap-1.5">
              <Button size="sm" onClick={() => void handleSave()}>
                <Save className="h-3.5 w-3.5" />
                <span>Save</span>
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setDraftContent(section.content);
                  setIsEditing(false);
                }}
              >
                <X className="h-3.5 w-3.5" />
                <span>Cancel</span>
              </Button>
            </div>
          ) : (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setIsEditing(true)}
            >
              <Pencil className="h-3.5 w-3.5" />
              <span>Edit</span>
            </Button>
          )
        ) : null}
      </CardHeader>

      <CardContent>
        {isEditing ? (
          <Textarea
            value={draftContent}
            onChange={(event) => setDraftContent(event.target.value)}
            className="min-h-32 text-sm"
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
