import { cn } from "./ui";

export function Logo({ size = 40, className }: { size?: number; className?: string }) {
  return (
    <img
      src="/tth-logo-256.jpg"
      alt="The Tea House"
      width={size}
      height={size}
      className={cn("rounded-full bg-black object-cover gold-ring", className)}
      style={{ width: size, height: size }}
    />
  );
}

export function BrandLockup({ compact, light = true }: { compact?: boolean; light?: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <Logo size={compact ? 36 : 44} />
      <div className="leading-tight">
        <div className={cn("font-script text-2xl", light ? "gold-text" : "text-gold-700")}>The Tea House</div>
        {!compact && <div className={cn("text-[10px] uppercase tracking-[0.2em]", light ? "text-stone-400" : "text-stone-500")}>Every sip · Every visit</div>}
      </div>
    </div>
  );
}
