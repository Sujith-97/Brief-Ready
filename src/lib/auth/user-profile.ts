import type { User } from "@supabase/supabase-js";

export interface UserProfileSummary {
  id: string;
  name: string;
  email: string;
  initials: string;
  role: string | null;
}

function getInitials(name: string, email: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  const first = parts[0];
  const last = parts[parts.length - 1];

  if (first && last && parts.length >= 2) {
    return `${first.charAt(0)}${last.charAt(0)}`.toUpperCase();
  }

  if (first && first.length >= 2) {
    return first.slice(0, 2).toUpperCase();
  }

  const emailPrefix = email.split("@")[0] ?? "BR";
  return (emailPrefix.slice(0, 2) || "BR").toUpperCase();
}

function formatNameFromEmail(email: string): string {
  const prefix = email.split("@")[0] ?? "User";
  return prefix
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function toUserProfileSummary(user: User): UserProfileSummary {
  const metadata = (user.user_metadata ?? {}) as Record<string, unknown>;
  const rawName =
    (typeof metadata.full_name === "string" && metadata.full_name.trim()) ||
    (typeof metadata.name === "string" && metadata.name.trim()) ||
    "";

  const email = user.email ?? "";
  const name = rawName || (email ? formatNameFromEmail(email) : "Team Member");
  const role =
    typeof metadata.role === "string" && metadata.role.trim()
      ? metadata.role.trim()
      : null;

  return {
    id: user.id,
    name,
    email,
    initials: getInitials(name, email),
    role,
  };
}
