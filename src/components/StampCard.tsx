import { Gift } from "lucide-react";
import type { LoyaltyProgress } from "../lib/types";
import { cn } from "./ui";

function Cup({ filled, milestone, size }: { filled: boolean; milestone: boolean; size: "sm" | "lg" }) {
  const dim = size === "lg" ? "h-12 w-12 sm:h-14 sm:w-14" : "h-8 w-8";
  return (
    <div
      className={cn(
        "relative flex items-center justify-center rounded-full border transition",
        dim,
        filled ? "gold-bg border-gold-300 text-ink shadow-[0_0_12px_rgba(230,179,37,0.45)]" : "border-white/15 bg-white/5 text-white/30",
        milestone && !filled && "border-gold-400/60 border-dashed text-gold-300/80",
      )}
    >
      {milestone ? <Gift className={size === "lg" ? "h-5 w-5" : "h-3.5 w-3.5"} /> : <span className={size === "lg" ? "text-xl" : "text-sm"}>☕</span>}
    </div>
  );
}

export function StampCard({ progress, size = "lg", name }: { progress: LoyaltyProgress; size?: "sm" | "lg"; name?: string }) {
  const total = progress.cycle_length || 5;
  const milestoneVisits = new Set(progress.milestones.map((m) => m.visit));
  const cups = Array.from({ length: total }, (_, i) => i + 1);
  const message =
    progress.visits_to_next === 1
      ? `Just one more visit to unlock ${progress.next_reward_name}!`
      : progress.visits_to_next
        ? `${progress.visits_to_next} more visits to ${progress.next_reward_name}`
        : "All rewards on this card collected!";

  return (
    <div className={cn("ink-panel gold-ring relative overflow-hidden rounded-3xl text-white", size === "lg" ? "p-5 sm:p-6" : "p-4")}>
      <div className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-gold-400/10 blur-2xl" />
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className={cn("font-script gold-text", size === "lg" ? "text-3xl" : "text-xl")}>{progress.program_name}</div>
          {name && <div className="text-sm text-stone-300">{name}</div>}
        </div>
        <div className="text-right">
          <div className={cn("font-bold gold-text", size === "lg" ? "text-3xl" : "text-xl")}>
            {progress.cycle_position}/{total}
          </div>
          <div className="text-[11px] uppercase tracking-wider text-stone-400">
            {progress.cycle_number > 1 ? `Card ${progress.cycle_number}` : "This card"}
          </div>
        </div>
      </div>

      <div className={cn("mt-4 grid grid-cols-5 justify-items-center", size === "lg" ? "gap-3" : "gap-2")}>
        {cups.map((n) => (
          <Cup key={n} filled={n <= progress.cycle_position} milestone={milestoneVisits.has(n)} size={size} />
        ))}
      </div>

      <div className={cn("mt-4 rounded-2xl bg-white/5 px-3 py-2.5 text-center", size === "lg" ? "text-sm" : "text-xs")}>
        <span className="text-gold-100">{message}</span>
      </div>

      {size === "lg" && (
        <div className="mt-4 grid grid-cols-3 gap-2 text-center">
          {progress.milestones.map((m) => (
            <div key={m.visit} className={cn("rounded-xl border px-2 py-2", m.achieved ? "border-gold-400/60 bg-gold-400/10" : "border-white/10")}>
              <div className="text-[10px] uppercase tracking-wider text-stone-400">Visit {m.visit}</div>
              <div className={cn("text-xs font-semibold", m.achieved ? "text-gold-200" : "text-stone-200")}>{m.reward_name}</div>
            </div>
          ))}
        </div>
      )}
      <div className="mt-3 text-center text-[11px] text-stone-500">Lifetime visits: {progress.lifetime_visits}</div>
    </div>
  );
}
