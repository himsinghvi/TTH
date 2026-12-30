import { useEffect, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type Ref, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { AlertCircle, CheckCircle2, Info, Loader2, X } from "lucide-react";
import { useToasts } from "../lib/toast";
import { STATUS_STYLES, SEGMENT_LABELS } from "../lib/types";
import { initials } from "../lib/format";

export function cn(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ");
}

/* ------------------------------------------------------------------ Button */

type Variant = "primary" | "dark" | "outline" | "ghost" | "danger" | "success" | "light";
type Size = "sm" | "md" | "lg" | "xl";

const variants: Record<Variant, string> = {
  primary: "gold-bg text-ink shadow-sm hover:brightness-105 active:brightness-95",
  dark: "bg-ink text-gold-200 hover:bg-ink-2 active:bg-ink-3",
  outline: "border border-stone-300 bg-white text-ink hover:bg-stone-50",
  ghost: "text-ink hover:bg-stone-100",
  danger: "bg-red-600 text-white hover:bg-red-700",
  success: "bg-leaf text-white hover:brightness-110",
  light: "bg-white/10 text-gold-100 hover:bg-white/15 border border-white/10",
};
const sizes: Record<Size, string> = {
  sm: "h-9 px-3 text-sm rounded-lg gap-1.5",
  md: "h-11 px-4 text-sm rounded-xl gap-2",
  lg: "h-12 px-5 text-base rounded-xl gap-2",
  xl: "h-14 px-6 text-lg rounded-2xl gap-2.5",
};

export function Button({
  variant = "primary",
  size = "md",
  loading,
  className,
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; loading?: boolean }) {
  return (
    <button
      className={cn(
        "inline-flex items-center justify-center font-semibold transition select-none disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap",
        variants[variant],
        sizes[size],
        className,
      )}
      disabled={disabled || loading}
      {...rest}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" />}
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ Layout bits */

export function Card({ className, children, onClick }: { className?: string; children: ReactNode; onClick?: () => void }) {
  return (
    <div
      onClick={onClick}
      className={cn("rounded-2xl border border-stone-200/80 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]", onClick && "cursor-pointer hover:border-gold-300", className)}
    >
      {children}
    </div>
  );
}

export function CardHeader({ title, subtitle, action, icon }: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 px-4 pt-4 pb-2 sm:px-5">
      <div className="flex items-start gap-2.5 min-w-0">
        {icon && <div className="mt-0.5 text-gold-600">{icon}</div>}
        <div className="min-w-0">
          <h3 className="font-semibold text-ink truncate">{title}</h3>
          {subtitle && <p className="text-xs text-stone-500 mt-0.5">{subtitle}</p>}
        </div>
      </div>
      {action}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions, back }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; back?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        {back}
        <h1 className="text-2xl font-bold tracking-tight text-ink">{title}</h1>
        {subtitle && <p className="text-sm text-stone-500 mt-1">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Badge({ children, className, status }: { children?: ReactNode; className?: string; status?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide",
        status ? STATUS_STYLES[status] ?? "bg-stone-100 text-stone-600" : "bg-stone-100 text-stone-600",
        className,
      )}
    >
      {children ?? status?.toLowerCase()}
    </span>
  );
}

const SEGMENT_STYLE: Record<string, string> = {
  NEWBIE: "bg-sky-100 text-sky-700",
  REGULAR: "bg-gold-100 text-gold-800",
  CHAI_LOVER: "bg-orange-100 text-orange-800",
  COFFEE_FAN: "bg-amber-900/10 text-amber-900",
  VIP: "bg-ink text-gold-300",
  AT_RISK: "bg-amber-100 text-amber-800",
  LOST: "bg-red-100 text-red-700",
  CHAMPION: "bg-purple-100 text-purple-700",
};

export function SegmentBadge({ segment }: { segment: string }) {
  return (
    <span className={cn("inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold", SEGMENT_STYLE[segment] ?? "bg-stone-100")}>
      {SEGMENT_LABELS[segment] ?? segment}
    </span>
  );
}

export function Avatar({ name, size = "md", tone = "dark", className }: { name: string; size?: "sm" | "md" | "lg"; tone?: "dark" | "gold"; className?: string }) {
  const s = { sm: "h-8 w-8 text-xs", md: "h-10 w-10 text-sm", lg: "h-14 w-14 text-lg" }[size];
  return (
    <div className={cn("flex shrink-0 items-center justify-center rounded-full font-semibold", tone === "gold" ? "gold-bg text-ink" : "bg-ink text-gold-300", s, className)}>
      {initials(name)}
    </div>
  );
}

/* ------------------------------------------------------------------ Form controls */

export function Field({ label, hint, error, children, className }: { label?: ReactNode; hint?: ReactNode; error?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cn("block", className)}>
      {label && <span className="mb-1.5 block text-sm font-medium text-stone-700">{label}</span>}
      {children}
      {hint && !error && <span className="mt-1 block text-xs text-stone-500">{hint}</span>}
      {error && <span className="mt-1 block text-xs text-red-600">{error}</span>}
    </label>
  );
}

const control = "w-full rounded-xl border border-stone-300 bg-white px-3.5 text-[15px] text-ink placeholder:text-stone-400 focus:border-gold-500 focus:outline-none focus:ring-4 focus:ring-gold-200/60 disabled:bg-stone-100";

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> }) {
  return <input className={cn(control, "h-12", className)} {...rest} />;
}

export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(control, "py-3 min-h-[90px]", className)} {...rest} />;
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cn(control, "h-12 pr-8", className)} {...rest}>
      {children}
    </select>
  );
}

export function Toggle({ checked, onChange, label, description }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; description?: ReactNode }) {
  return (
    <button type="button" onClick={() => onChange(!checked)} className="flex w-full items-center justify-between gap-4 text-left">
      <span>
        {label && <span className="block text-sm font-medium text-ink">{label}</span>}
        {description && <span className="block text-xs text-stone-500 mt-0.5">{description}</span>}
      </span>
      <span className={cn("relative inline-flex h-7 w-12 shrink-0 rounded-full transition", checked ? "bg-leaf" : "bg-stone-300")}>
        <span className={cn("absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition", checked ? "left-[22px]" : "left-0.5")} />
      </span>
    </button>
  );
}

export function Tabs<T extends string>({ value, onChange, options, className }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; count?: number }[]; className?: string }) {
  return (
    <div className={cn("flex gap-1.5 overflow-x-auto no-scrollbar", className)}>
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "flex h-10 shrink-0 items-center gap-1.5 rounded-full px-4 text-sm font-medium transition",
            value === o.value ? "bg-ink text-gold-200" : "bg-white text-stone-600 border border-stone-200 hover:border-stone-300",
          )}
        >
          {o.label}
          {o.count !== undefined && (
            <span className={cn("rounded-full px-1.5 text-[11px]", value === o.value ? "bg-gold-400 text-ink" : "bg-stone-100")}>{o.count}</span>
          )}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ Feedback */

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn("h-5 w-5 animate-spin text-gold-600", className)} />;
}

export function PageLoader({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-20 text-stone-500">
      <Spinner className="h-8 w-8" />
      <span className="text-sm">{label}</span>
    </div>
  );
}

export function EmptyState({ icon, title, text, action }: { icon?: ReactNode; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      {icon && <div className="mb-3 text-4xl">{icon}</div>}
      <p className="font-semibold text-ink">{title}</p>
      {text && <p className="mt-1 max-w-sm text-sm text-stone-500">{text}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-red-200 bg-red-50 p-6 text-center">
      <AlertCircle className="h-6 w-6 text-red-600" />
      <p className="text-sm text-red-800">{error instanceof Error ? error.message : "Could not load this page"}</p>
      {onRetry && (
        <Button size="sm" variant="outline" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function Stat({ label, value, sub, icon, tone = "light", className }: { label: string; value: ReactNode; sub?: ReactNode; icon?: ReactNode; tone?: "light" | "dark"; className?: string }) {
  return (
    <div
      className={cn(
        "rounded-2xl p-4 sm:p-5",
        tone === "dark" ? "ink-panel text-white gold-ring" : "border border-stone-200/80 bg-white",
        className,
      )}
    >
      <div className="flex items-center justify-between">
        <span className={cn("text-xs font-medium uppercase tracking-wide", tone === "dark" ? "text-gold-200/80" : "text-stone-500")}>{label}</span>
        {icon && <span className={tone === "dark" ? "text-gold-300" : "text-gold-600"}>{icon}</span>}
      </div>
      <div className={cn("mt-2 text-2xl font-bold sm:text-[28px]", tone === "dark" && "gold-text")}>{value}</div>
      {sub && <div className={cn("mt-1 text-xs", tone === "dark" ? "text-stone-300" : "text-stone-500")}>{sub}</div>}
    </div>
  );
}

export function ProgressBar({ value, max, className }: { value: number; max: number; className?: string }) {
  const pct = max ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div className={cn("h-2 w-full overflow-hidden rounded-full bg-stone-200", className)}>
      <div className="h-full rounded-full gold-bg transition-all" style={{ width: `${pct}%` }} />
    </div>
  );
}

/* ------------------------------------------------------------------ Modal / sheet */

export function Modal({ open, onClose, title, children, footer, size = "md" }: { open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode; footer?: ReactNode; size?: "sm" | "md" | "lg" }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, onClose]);
  if (!open) return null;
  const w = { sm: "sm:max-w-sm", md: "sm:max-w-lg", lg: "sm:max-w-2xl" }[size];
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div className="absolute inset-0 bg-ink/60 backdrop-blur-[2px]" onClick={onClose} />
      <div className={cn("relative flex max-h-[92vh] w-full flex-col rounded-t-3xl bg-white shadow-2xl animate-slide-up sm:rounded-3xl", w)}>
        <div className="flex items-center justify-between gap-3 border-b border-stone-100 px-5 py-4">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button onClick={onClose} className="rounded-full p-2 text-stone-500 hover:bg-stone-100" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex gap-2 border-t border-stone-100 px-5 py-4 safe-bottom">{footer}</div>}
      </div>
    </div>
  );
}

export function ReasonDialog({
  open, onClose, title, description, confirmLabel = "Confirm", danger, onConfirm, requireReason = true, placeholder,
}: {
  open: boolean; onClose: () => void; title: string; description?: ReactNode; confirmLabel?: string; danger?: boolean;
  onConfirm: (reason: string) => Promise<unknown> | void; requireReason?: boolean; placeholder?: string;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) setReason("");
  }, [open]);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="outline" className="flex-1" onClick={onClose}>
            Back
          </Button>
          <Button
            variant={danger ? "danger" : "primary"}
            className="flex-1"
            loading={busy}
            disabled={requireReason && reason.trim().length < 3}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm(reason.trim());
                onClose();
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {description && <div className="mb-3 text-sm text-stone-600">{description}</div>}
      {requireReason && <Textarea autoFocus placeholder={placeholder ?? "Reason (kept in the audit log)"} value={reason} onChange={(e) => setReason(e.target.value)} />}
    </Modal>
  );
}

/* ------------------------------------------------------------------ Toaster */

export function Toaster() {
  const { toasts, dismiss } = useToasts();
  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-[60] flex flex-col items-center gap-2 px-3">
      {toasts.map((t) => (
        <div
          key={t.id}
          onClick={() => dismiss(t.id)}
          className={cn(
            "pointer-events-auto flex max-w-md items-start gap-2.5 rounded-2xl px-4 py-3 text-sm shadow-lg animate-slide-up",
            t.kind === "success" && "bg-ink text-gold-100",
            t.kind === "error" && "bg-red-600 text-white",
            t.kind === "info" && "bg-white text-ink border border-stone-200",
          )}
        >
          {t.kind === "success" ? <CheckCircle2 className="h-5 w-5 shrink-0 text-gold-400" /> : t.kind === "error" ? <AlertCircle className="h-5 w-5 shrink-0" /> : <Info className="h-5 w-5 shrink-0 text-gold-600" />}
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  );
}
