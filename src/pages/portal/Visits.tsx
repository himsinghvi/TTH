import { useQuery } from "@tanstack/react-query";
import { portalApi } from "../../lib/api";
import { fmtDateTime, rupees } from "../../lib/format";
import { ErrorState, PageLoader, cn } from "../../components/ui";
import { darkCard } from "./usePortal";

interface Visit { id: string; invoice_number: string; completed_at: string; total_paise: number; discount_paise: number; status: string; items: { name: string; quantity: number }[] }

export default function PortalVisits() {
  const { data, isLoading, error } = useQuery({ queryKey: ["portal-visits"], queryFn: () => portalApi.get<{ items: Visit[] }>("/portal/me/visits") });
  if (isLoading) return <PageLoader />;
  if (error || !data) return <ErrorState error={error} />;
  const done = data.items.filter((v) => v.status === "COMPLETED");
  const saved = done.reduce((s, v) => s + v.discount_paise, 0);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">My visits</h1>
      <div className="grid grid-cols-2 gap-3">
        <div className={`${darkCard} p-4`}><div className="text-xs text-stone-400">Visits</div><div className="text-2xl font-bold gold-text">{done.length}</div></div>
        <div className={`${darkCard} p-4`}><div className="text-xs text-stone-400">You saved</div><div className="text-2xl font-bold gold-text">{rupees(saved)}</div></div>
      </div>
      {data.items.length === 0 ? (
        <div className={`${darkCard} p-8 text-center text-stone-400`}>Your visits will appear here after your first order.</div>
      ) : (
        <div className={`${darkCard} divide-y divide-white/5`}>
          {data.items.map((v) => (
            <div key={v.id} className={cn("flex items-start justify-between gap-3 p-4", v.status !== "COMPLETED" && "opacity-50")}>
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">{v.items.map((i) => `${i.name}${i.quantity > 1 ? ` ×${i.quantity}` : ""}`).join(", ")}</div>
                <div className="text-xs text-stone-500">{fmtDateTime(v.completed_at)}{v.status !== "COMPLETED" ? ` · ${v.status.toLowerCase()}` : ""}</div>
              </div>
              <div className="shrink-0 text-right">
                <div className="font-semibold">{rupees(v.total_paise)}</div>
                {v.discount_paise > 0 && <div className="text-[11px] text-green-400">saved {rupees(v.discount_paise)}</div>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
