import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, Plus, Users } from "lucide-react";
import { api } from "../../lib/api";
import { fmtDate, rupees } from "../../lib/format";
import type { Campaign } from "../../lib/types";
import { CAMPAIGN_TYPE_META } from "../../lib/types";
import { Badge, Button, Card, EmptyState, ErrorState, PageHeader, PageLoader, Tabs } from "../../components/ui";

export default function Campaigns() {
  const [status, setStatus] = useState("ALL");
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["campaigns"],
    queryFn: () => api.get<{ items: Campaign[]; counts: Record<string, number> }>("/campaigns"),
  });
  const items = (data?.items ?? []).filter((c) => status === "ALL" || c.status === status);
  const order = { ACTIVE: 0, SCHEDULED: 1, PAUSED: 2, DRAFT: 3, COMPLETED: 4 } as Record<string, number>;
  items.sort((a, b) => order[a.status] - order[b.status]);

  return (
    <div>
      <PageHeader
        title="Campaigns"
        subtitle="Offers, loyalty weeks, referrals, draws and more"
        actions={
          <Link to="/admin/campaigns/new">
            <Button><Plus className="h-4 w-4" /> Create campaign</Button>
          </Link>
        }
      />
      <Tabs
        className="mb-4"
        value={status}
        onChange={setStatus}
        options={["ALL", "ACTIVE", "SCHEDULED", "DRAFT", "PAUSED", "COMPLETED"].map((s) => ({
          value: s,
          label: s === "ALL" ? "All" : s.charAt(0) + s.slice(1).toLowerCase(),
          count: s === "ALL" ? data?.items.length : data?.counts?.[s] ?? 0,
        }))}
      />
      {isLoading ? (
        <PageLoader />
      ) : error ? (
        <ErrorState error={error} onRetry={refetch} />
      ) : !items.length ? (
        <Card>
          <EmptyState icon="📣" title="No campaigns here" text="Start from a ready-made template. It takes a minute." action={<Link to="/admin/campaigns/new"><Button>Create campaign</Button></Link>} />
        </Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {items.map((c) => {
            const meta = CAMPAIGN_TYPE_META[c.campaign_type];
            return (
              <Link key={c.id} to={`/admin/campaigns/${c.id}`}>
                <Card className="h-full p-4 transition hover:border-gold-300 hover:shadow-md">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-cream text-2xl">{meta?.icon ?? "📣"}</span>
                      <div>
                        <div className="font-semibold leading-tight">{c.name}</div>
                        <div className="text-xs text-stone-500">{meta?.label ?? c.campaign_type_label}</div>
                      </div>
                    </div>
                    <Badge status={c.status} />
                  </div>
                  <p className="mt-3 line-clamp-2 text-sm text-stone-600">{c.summary}</p>
                  <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-stone-500">
                    <span className="flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" /> {fmtDate(c.start_at, { year: undefined })} – {fmtDate(c.end_at)}</span>
                    {c.metrics && <span className="flex items-center gap-1"><Users className="h-3.5 w-3.5" /> {c.metrics.participants} joined</span>}
                  </div>
                  {c.metrics && c.status !== "DRAFT" && (
                    <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl bg-cream px-3 py-2 text-center">
                      <div><div className="text-sm font-bold">{c.metrics.rewards_issued + c.metrics.entries}</div><div className="text-[10px] text-stone-500">{c.campaign_type === "LUCKY_DRAW" || c.campaign_type === "ENGAGEMENT" ? "entries" : "rewards"}</div></div>
                      <div><div className="text-sm font-bold">{rupees(c.metrics.total_cost_paise)}</div><div className="text-[10px] text-stone-500">cost</div></div>
                      <div><div className="text-sm font-bold">{rupees(c.metrics.attributed_revenue_paise)}</div><div className="text-[10px] text-stone-500">sales</div></div>
                    </div>
                  )}
                </Card>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
