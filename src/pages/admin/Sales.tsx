import { useState } from "react";
import { Link } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Download, Search } from "lucide-react";
import { api, downloadFile, qs } from "../../lib/api";
import { fmtDate, fmtTime, rupees, todayIST } from "../../lib/format";
import { useOffline } from "../../lib/offline";
import { errorText, toast } from "../../lib/toast";
import type { Receipt } from "../../lib/types";
import { Badge, Button, Card, EmptyState, ErrorState, Input, PageHeader, PageLoader, Tabs, cn } from "../../components/ui";

export default function Sales() {
  const [day, setDay] = useState(todayIST());
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const { pending, remove } = useOffline();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["transactions", day, q, status],
    queryFn: () => api.get<{ items: Receipt[]; total: number }>(`/transactions${qs({ day: q ? undefined : day, q, status, limit: 300 })}`),
    placeholderData: keepPreviousData,
  });
  const items = data?.items ?? [];
  const completed = items.filter((t) => t.transaction_status === "COMPLETED");
  const revenue = completed.reduce((s, t) => s + t.total_paise, 0);
  const byMethod = completed.reduce<Record<string, number>>((m, t) => ({ ...m, [t.payment_method]: (m[t.payment_method] ?? 0) + t.total_paise }), {});

  return (
    <div>
      <PageHeader
        title="Bills"
        subtitle="Every sale, with receipts, cancellations and refunds"
        actions={
          <Button variant="outline" onClick={() => downloadFile(`/analytics/export${qs({ kind: "transactions", date_from: day, date_to: day })}`, `tth-sales-${day}.csv`).catch((e) => toast.error(errorText(e)))}>
            <Download className="h-4 w-4" /> Export day
          </Button>
        }
      />

      {pending.length > 0 && (
        <Card className="mb-4 border-amber-200 bg-amber-50 p-4">
          <div className="mb-2 text-sm font-semibold text-amber-900">{pending.length} offline bill(s) waiting to sync</div>
          {pending.map((p) => (
            <div key={p.idempotency_key} className="flex items-center justify-between gap-2 border-t border-amber-200 py-2 text-sm">
              <span className="min-w-0 truncate">
                {p.customer_name ?? "Walk-in"} · {p.items.map((i) => `${i.name} ×${i.quantity}`).join(", ")} · ~{rupees(p.estimated_total_paise)}
                {p.error && <span className="block text-xs text-red-700">{p.error}</span>}
              </span>
              {p.error && <Button size="sm" variant="ghost" onClick={() => remove(p.idempotency_key)}>Discard</Button>}
            </div>
          ))}
        </Card>
      )}

      <div className="mb-4 flex flex-wrap gap-2">
        <Input type="date" value={day} max={todayIST()} onChange={(e) => setDay(e.target.value)} className="w-44" disabled={!!q} />
        <div className="relative min-w-[200px] flex-1">
          <Search className="absolute left-3.5 top-3.5 h-5 w-5 text-stone-400" />
          <Input className="pl-11" placeholder="Search invoice, customer or mobile (all dates)" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>
      <Tabs
        className="mb-4"
        value={status}
        onChange={setStatus}
        options={[
          { value: "", label: "All" },
          { value: "COMPLETED", label: "Completed" },
          { value: "CANCELLED", label: "Cancelled" },
          { value: "REFUNDED", label: "Refunded" },
        ]}
      />

      {!q && (
        <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Card className="p-4"><div className="text-xs text-stone-500">Revenue · {fmtDate(day + "T06:00:00Z", { year: undefined })}</div><div className="text-2xl font-bold">{rupees(revenue)}</div></Card>
          <Card className="p-4"><div className="text-xs text-stone-500">Bills</div><div className="text-2xl font-bold">{completed.length}</div></Card>
          {Object.entries(byMethod).slice(0, 2).map(([m, v]) => (
            <Card key={m} className="p-4"><div className="text-xs text-stone-500">{m}</div><div className="text-2xl font-bold">{rupees(v)}</div></Card>
          ))}
        </div>
      )}

      {isLoading ? (
        <PageLoader />
      ) : error ? (
        <ErrorState error={error} onRetry={refetch} />
      ) : !items.length ? (
        <Card><EmptyState icon="🧾" title="No bills" text={q ? "Nothing matches your search." : "No sales recorded on this day."} /></Card>
      ) : (
        <Card className="divide-y divide-stone-100">
          {items.map((t) => (
            <Link key={t.id} to={`/admin/sales/${t.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-cream/60">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{t.customer?.name ?? "Walk-in"}</span>
                  {t.is_offline && <Badge className="normal-case">offline</Badge>}
                  {t.transaction_status !== "COMPLETED" && <Badge status={t.transaction_status} />}
                </div>
                <div className="truncate text-xs text-stone-500">{t.items.map((i) => `${i.name} ×${i.quantity}`).join(", ")}</div>
              </div>
              <div className="shrink-0 text-right">
                <div className={cn("font-semibold", t.transaction_status !== "COMPLETED" && "text-stone-400 line-through")}>{rupees(t.total_paise)}</div>
                <div className="text-[11px] text-stone-400">{q ? fmtDate(t.completed_at, { year: undefined }) + " · " : ""}{fmtTime(t.completed_at)} · {t.payment_method}</div>
              </div>
            </Link>
          ))}
        </Card>
      )}
    </div>
  );
}
