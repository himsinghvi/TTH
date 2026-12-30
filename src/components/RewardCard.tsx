import { Gift } from "lucide-react";
import { fmtDate } from "../lib/format";
import type { Reward } from "../lib/types";
import { Badge, cn } from "./ui";

const SOURCE_LABEL: Record<string, string> = {
  LOYALTY: "Chai Card",
  CAMPAIGN: "Campaign",
  REFERRAL: "Referral",
  BIRTHDAY: "Birthday",
  WIN_BACK: "Welcome back",
  DRAW: "Lucky draw",
  ENGAGEMENT: "Story winner",
  MANUAL: "Gift from TTH",
};

export function RewardCard({ reward, selected, onClick, dark, showCustomer, action }: {
  reward: Reward; selected?: boolean; onClick?: () => void; dark?: boolean; showCustomer?: boolean; action?: React.ReactNode;
}) {
  const expSoon = reward.expires_at && new Date(reward.expires_at).getTime() - Date.now() < 3 * 86400000;
  return (
    <div
      onClick={onClick}
      className={cn(
        "flex items-center gap-3 rounded-2xl border p-3 transition",
        onClick && "cursor-pointer",
        dark ? "border-white/10 bg-white/5 text-white" : "border-stone-200 bg-white",
        selected && "border-gold-500 bg-gold-50 ring-2 ring-gold-300",
      )}
    >
      <div className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-xl", reward.status === "AVAILABLE" ? "gold-bg text-ink" : "bg-stone-200 text-stone-500")}>
        <Gift className="h-5 w-5" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className={cn("truncate font-semibold", dark && !selected && "text-gold-100", selected && "text-ink")}>{reward.name}</span>
          {reward.status !== "AVAILABLE" && <Badge status={reward.status} />}
        </div>
        <div className={cn("truncate text-xs", dark && !selected ? "text-stone-400" : "text-stone-500")}>
          {showCustomer && reward.customer_name ? `${reward.customer_name} · ` : ""}
          {SOURCE_LABEL[reward.source] ?? reward.source}
          {reward.description ? ` · ${reward.description}` : ""}
        </div>
        {reward.status === "AVAILABLE" && reward.expires_at && (
          <div className={cn("text-[11px]", expSoon ? "text-red-600 font-semibold" : dark && !selected ? "text-stone-500" : "text-stone-400")}>
            Valid till {fmtDate(reward.expires_at)}
          </div>
        )}
        {reward.status === "REDEEMED" && <div className="text-[11px] text-stone-400">Redeemed {fmtDate(reward.redeemed_at)}</div>}
      </div>
      {action}
      {onClick && (
        <div className={cn("h-6 w-6 shrink-0 rounded-full border-2", selected ? "border-gold-600 bg-gold-500" : dark ? "border-white/30" : "border-stone-300")}>
          {selected && <div className="m-[5px] h-2 w-2 rounded-full bg-white" />}
        </div>
      )}
    </div>
  );
}
