import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { cn } from "@/lib/utils";

export interface StatusBannerProps {
  variant: "error" | "success" | "info";
  message: string;
  onDismiss?: () => void;
  className?: string;
}

const BANNER_STYLES = {
  error: {
    container: "border-red-200 bg-red-50 text-red-800",
    icon: AlertCircle,
    role: "alert" as const,
  },
  success: {
    container: "border-emerald-200 bg-emerald-50 text-emerald-800",
    icon: CheckCircle2,
    role: "status" as const,
  },
  info: {
    container: "border-indigo-200 bg-indigo-50 text-indigo-800",
    icon: Info,
    role: "status" as const,
  },
};

export function StatusBanner({
  variant,
  message,
  onDismiss,
  className,
}: StatusBannerProps) {
  const style = BANNER_STYLES[variant];
  const Icon = style.icon;

  return (
    <div
      role={style.role}
      aria-live={variant === "error" ? "assertive" : "polite"}
      className={cn(
        "flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-xs leading-relaxed print:hidden",
        style.container,
        className,
      )}
    >
      <div className="flex items-start gap-2 min-w-0">
        <Icon className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
        <span className="break-words">{message}</span>
      </div>
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss notification"
          className="rounded p-1 -m-0.5 shrink-0 hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
