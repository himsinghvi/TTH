import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { portalApi } from "../../lib/api";
import type { Reward } from "../../lib/types";
import { ErrorState, PageLoader, cn } from "../../components/ui";
import { RewardCard } from "../../components/RewardCard";
import { darkCard } from "./usePortal";

export default function PortalRewards() {
  const [tab, setTab] = useState<"AVAILABLE" | "USED">("AVAILABLE");
  const { data, isLoading, error } = useQuery({ queryKey: ["portal-rewards"], queryFn: () => portalApi.get<{ items: Reward[] }>("/portal/me/rewards") });
  if (isLoading) return <PageLoader />;
  if (error || !data) return <ErrorState error={error} />;
  const items = data.items.filter((r) => (tab === "AVAILABLE" ? r.status === "AVAILABLE" : r.status !== "AVAILABLE"));
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">My rewards</h1>
      <div className="grid grid-cols-2 rounded-full bg-white/5 p-1">
        {(["AVAILABLE", "USED"] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={cn("rounded-full py-2 text-sm font-medium", tab === t ? "gold-bg text-ink" : "text-stone-400")}>
            {t === "AVAILABLE" ? `Ready (${data.items.filter((r) => r.status === "AVAILABLE").length})` : "Used & expired"}
          </button>
        ))}
      </div>
      {items.length === 0 ? (
        <div className={`${darkCard} p-8 text-center`}>
          <div className="text-4xl">{tab === "AVAILABLE" ? "☕" : "📜"}</div>
          <p className="mt-2 font-semibold">{tab === "AVAILABLE" ? "No rewards yet" : "Nothing here yet"}</p>
          {tab === "AVAILABLE" && <p className="mt-1 text-sm text-stone-400">Keep collecting stamps. Your 5th visit brings a free tea!</p>}
        </div>
      ) : (
        <div className="space-y-2">{items.map((r) => <RewardCard key={r.id} reward={r} dark />)}</div>
      )}
      {tab === "AVAILABLE" && items.length > 0 && <p className="text-center text-xs text-stone-500">To use a reward, show your card at the counter before paying.</p>}
    </div>
  );
}
