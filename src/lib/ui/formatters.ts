import type {
  DeveloperApprovalStatus,
  ImportanceBand,
  RequirementCategory,
} from "@/types";

export const REQUIREMENT_CATEGORY_LABELS: Record<RequirementCategory, string> = {
  functional: "Functional",
  non_functional: "Non-Functional",
  technical: "Technical",
  constraint: "Constraint",
  ux: "UX & Design",
};

export const APPROVAL_STATUS_LABELS: Record<DeveloperApprovalStatus, string> = {
  pending: "Pending Review",
  approved: "Approved",
  needs_revision: "Needs Revision",
  rejected: "Rejected",
};

export const PRIORITY_BAND_LABELS: Record<ImportanceBand, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
};

export function formatShortDate(isoDate: string | null | undefined): string {
  if (!isoDate) return "—";
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

export function formatMonthDay(isoDate: string | null | undefined): string {
  if (!isoDate) return "—";
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
  }).format(date);
}

export function formatDateTime(isoDate: string | null | undefined): string {
  if (!isoDate) return "—";
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}
