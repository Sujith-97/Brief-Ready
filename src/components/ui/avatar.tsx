import * as React from "react";
import { cn } from "@/lib/utils";

export interface AvatarProps extends React.HTMLAttributes<HTMLDivElement> {
  initials: string;
  size?: "sm" | "md" | "lg";
}

const SIZE_CLASSES = {
  sm: "h-7 w-7 text-[11px]",
  md: "h-8 w-8 text-xs",
  lg: "h-11 w-11 text-sm",
} as const;

export function Avatar({
  initials,
  size = "md",
  className,
  ...props
}: AvatarProps) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-lg bg-indigo-50 font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-200/80 select-none",
        SIZE_CLASSES[size],
        className,
      )}
      {...props}
    >
      {initials}
    </div>
  );
}
