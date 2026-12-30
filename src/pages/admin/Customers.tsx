import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Download, Search, UserPlus } from "lucide-react";
import { api, downloadFile, qs } from "../../lib/api";
import { relative, rupees } from "../../lib/format";
import { errorText, toast } from "../../lib/toast";
import type { Customer } from "../../lib/types";
import { SEGMENT_LABELS } from "../../lib/types";
import { Avatar, Button, Card, EmptyState, ErrorState, Input, PageHeader, PageLoader, SegmentBadge, Select, Tabs } from "../../components/ui";
import { RegisterCustomerModal } from "../../components/CustomerForm";

const SEGMENTS = ["ALL", "NEWBIE", "REGULAR", "VIP", "CHAMPION", "CHAI_LOVER", "COFFEE_FAN", "AT_RISK", "LOST"];

export default function Customers() {
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const segment = params.get("segment") ?? "ALL";
  const [q, setQ] = useState("");
  const [sort, setSort] = useState("last_visit");
  const [registerOpen, setRegisterOpen] = useState(false);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["customers", q, segment, sort],
    queryFn: () => api.get<{ items: Customer[]; total: number; segment_counts: Record<string, number> }>(`/customers${qs({ q, segment, sort, limit: 200 })}`),
    placeholderData: keepPreviousData,
  });

  return (
    <div>
      <PageHeader
        title="Customers"
        subtitle={data ? `${data.total} customer${data.total === 1 ? "" : "s"}${segment !== "ALL" ? ` · ${SEGMENT_LABELS[segment]}` : ""}` : undefined}
        actions={
          <>
            <Button variant="outline" onClick={() => downloadFile("/analytics/export?kind=customers", "tth-customers.csv").catch((e) => toast.error(errorText(e)))}>
              <Download className="h-4 w-4" /> Export
            </Button>
            <Button onClick={() => setRegisterOpen(true)}>
              <UserPlus className="h-4 w-4" /> Add customer
            </Button>
          </>
        }
      />
      <div className="mb-3 flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3.5 top-3.5 h-5 w-5 text-stone-400" />
          <Input className="pl-11" placeholder="Search name, mobile or TTH code" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Select className="w-40" value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="last_visit">Last visit</option>
          <option value="visits">Most visits</option>
          <option value="spend">Top spend</option>
          <option value="referrals">Most referrals</option>
          <option value="recent">Newest</option>
          <option value="name">Name A–Z</option>
        </Select>
      </div>
      <Tabs
        className="mb-4"
        value={segment}
        onChange={(v) => setParams(v === "ALL" ? {} : { segment: v })}
        options={SEGMENTS.map((s) => ({ value: s, label: s === "ALL" ? "All" : SEGMENT_LABELS[s], count: s === "ALL" ? undefined : data?.segment_counts?.[s] ?? 0 }))}
      />

      {isLoading ? (
        <PageLoader />
      ) : error ? (
        <ErrorState error={error} onRetry={refetch} />
      ) : !data?.items.length ? (
        <Card>
          <EmptyState icon="🔍" title="No customers found" text="Try a different search or filter." />
        </Card>
      ) : (
        <Card className="divide-y divide-stone-100">
          {data.items.map((c) => (
            <Link key={c.id} to={`/admin/customers/${c.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-cream/60">
              <Avatar name={c.name} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold">{c.name}</span>
                  {c.segments.slice(0, 3).map((s) => (
                    <SegmentBadge key={s} segment={s} />
                  ))}
                  {c.referral_counts.total > 0 && (
                    <span
                      className="rounded-full bg-gold-50 px-2 py-0.5 text-[11px] font-semibold text-gold-800"
                      title={`${c.referral_counts.total} friend(s) joined with their number, ${c.referral_counts.completed} made a first purchase`}
                    >
                      🤝 {c.referral_counts.total} referral{c.referral_counts.total > 1 ? "s" : ""}
                    </span>
                  )}
                </div>
                <div className="text-xs text-stone-500">
                  {c.phone} · {c.customer_code}
                </div>
              </div>
              <div className="hidden text-right text-sm sm:block">
                <div className="font-semibold">{c.stats.transactions} visits</div>
                <div className="text-xs text-stone-500">{rupees(c.stats.total_spend_paise)} spent</div>
              </div>
              <div className="w-24 text-right text-xs text-stone-500">{c.stats.last_visit_at ? relative(c.stats.last_visit_at) : "No visits"}</div>
            </Link>
          ))}
        </Card>
      )}

      <RegisterCustomerModal
        open={registerOpen}
        onClose={() => setRegisterOpen(false)}
        onDone={(c) => {
          setRegisterOpen(false);
          nav(`/admin/customers/${c.id}`);
        }}
      />
    </div>
  );
}
