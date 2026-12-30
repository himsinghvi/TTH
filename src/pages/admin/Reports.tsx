import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Download, TrendingDown, TrendingUp } from "lucide-react";
import { api, downloadFile, qs } from "../../lib/api";
import { addDays, fmtDate, rupees, todayIST } from "../../lib/format";
import { errorText, toast } from "../../lib/toast";
import type { Campaign } from "../../lib/types";
import { CAMPAIGN_TYPE_META } from "../../lib/types";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, PageHeader, PageLoader, ProgressBar, Stat, Tabs, cn } from "../../components/ui";

const GOLD = ["#c9a24b", "#0f0c08", "#e3c77d", "#8a6a2a", "#a8a29e", "#f0dca8", "#57534e", "#d6b25e"];
const shortDate = (d: string) => fmtDate(d + "T06:00:00Z", { year: undefined });
const hourLabel = (h: number) => `${h % 12 || 12}${h < 12 ? "am" : "pm"}`;
const rs = (v: number) => `₹${Math.round(v / 100).toLocaleString("en-IN")}`;

const RANGES = [
  { id: "7", label: "7 days" },
  { id: "30", label: "30 days" },
  { id: "90", label: "90 days" },
];

function Section({ title, subtitle, children, className, action }: { title: string; subtitle?: string; children: ReactNode; className?: string; action?: ReactNode }) {
  return (
    <Card className={className}>
      <CardHeader title={title} subtitle={subtitle} action={action} />
      <div className="px-3 pb-4 sm:px-5">{children}</div>
    </Card>
  );
}

function SalesTab({ from, to }: { from: string; to: string }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ["report-sales", from, to],
    queryFn: () => api.get<any>(`/analytics/sales${qs({ date_from: from, date_to: to })}`),
    placeholderData: keepPreviousData,
  });
  if (isLoading) return <PageLoader />;
  if (error || !data) return <ErrorState error={error} />;
  const t = data.totals;
  const up = (t.change_percent ?? 0) >= 0;
  const topQty = Math.max(1, ...data.by_product.map((p: any) => p.quantity));
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat tone="dark" label="Revenue" value={rupees(t.revenue_paise)} sub={t.change_percent != null ? <span className="flex items-center gap-1">{up ? <TrendingUp className="h-3.5 w-3.5 text-green-400" /> : <TrendingDown className="h-3.5 w-3.5 text-red-400" />}{up ? "+" : ""}{t.change_percent}% vs previous period</span> : undefined} />
        <Stat label="Bills" value={t.transactions} sub={`${t.previous_transactions} in previous period`} />
        <Stat label="Average bill" value={rupees(t.average_bill_paise)} />
        <Stat label="Discounts given" value={rupees(t.discount_paise)} sub={t.peak_hour != null ? `Busiest hour: ${hourLabel(t.peak_hour)}` : undefined} />
      </div>
      <Section title="Daily revenue">
        <div className="h-64">
          <ResponsiveContainer>
            <BarChart data={data.daily}>
              <CartesianGrid vertical={false} stroke="#eee" />
              <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fontSize: 11 }} interval="preserveStartEnd" minTickGap={20} />
              <YAxis tickFormatter={rs} tick={{ fontSize: 11 }} width={60} />
              <Tooltip formatter={(v: number) => rupees(v)} labelFormatter={shortDate} />
              <Bar dataKey="revenue_paise" name="Revenue" fill="#c9a24b" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Section>
      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Best sellers" subtitle="By items sold">
          <div className="space-y-3">
            {data.by_product.slice(0, 10).map((p: any) => (
              <div key={p.name + p.unit_price_paise}>
                <div className="mb-1 flex justify-between text-sm"><span className="font-medium">{p.name} <span className="text-stone-400">@ {rupees(p.unit_price_paise)}</span></span><span>{p.quantity} · {rupees(p.revenue_paise)}</span></div>
                <ProgressBar value={p.quantity} max={topQty} />
              </div>
            ))}
            {!data.by_product.length && <EmptyState title="No sales in this period" />}
          </div>
        </Section>
        <Section title="Busy hours" subtitle="Revenue by hour of day">
          <div className="h-64">
            <ResponsiveContainer>
              <BarChart data={data.by_hour}>
                <XAxis dataKey="hour" tickFormatter={hourLabel} tick={{ fontSize: 11 }} />
                <YAxis tickFormatter={rs} tick={{ fontSize: 11 }} width={55} />
                <Tooltip formatter={(v: number) => rupees(v)} labelFormatter={(h: number) => hourLabel(h)} />
                <Bar dataKey="revenue_paise" name="Revenue" fill="#0f0c08" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Section>
        <Section title="By category">
          <div className="h-60">
            <ResponsiveContainer>
              <PieChart>
                <Pie data={data.by_category} dataKey="revenue_paise" nameKey="name" innerRadius={50} outerRadius={85} paddingAngle={2}>
                  {data.by_category.map((_: any, i: number) => <Cell key={i} fill={GOLD[i % GOLD.length]} />)}
                </Pie>
                <Tooltip formatter={(v: number) => rupees(v)} />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </Section>
        <Section title="Payments & weekdays">
          <div className="mb-4 flex flex-wrap gap-2">
            {data.by_payment.map((p: any) => (
              <div key={p.method} className="flex-1 rounded-xl bg-cream px-3 py-2">
                <div className="text-xs text-stone-500">{p.method}</div>
                <div className="font-bold">{rupees(p.revenue_paise)}</div>
                <div className="text-[11px] text-stone-400">{p.transactions} bills</div>
              </div>
            ))}
          </div>
          <div className="h-40">
            <ResponsiveContainer>
              <BarChart data={data.by_weekday}>
                <XAxis dataKey="day" tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v: number) => rupees(v)} />
                <Bar dataKey="revenue_paise" name="Revenue" fill="#e3c77d" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Section>
      </div>
    </div>
  );
}

function CustomersTab({ from, to }: { from: string; to: string }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ["report-customers", from, to],
    queryFn: () => api.get<any>(`/analytics/customers${qs({ date_from: from, date_to: to })}`),
    placeholderData: keepPreviousData,
  });
  if (isLoading) return <PageLoader />;
  if (error || !data) return <ErrorState error={error} />;
  const t = data.totals;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat tone="dark" label="Customers" value={t.total_customers} sub={`${t.new_in_range} new in this period`} />
        <Stat label="Come back again" value={`${t.repeat_rate_percent}%`} sub="Visited 2+ times" />
        <Stat label="Return within 7 days" value={`${t.retention_7d_percent}%`} sub={`${t.retention_30d_percent}% within 30 days`} />
        <Stat label="Avg spend / customer" value={rupees(t.average_spend_per_customer_paise)} sub={`${t.opted_in_whatsapp} on WhatsApp`} />
      </div>
      <Section title="New vs returning customers" subtitle="Unique registered customers per day">
        <div className="h-64">
          <ResponsiveContainer>
            <LineChart data={data.daily}>
              <CartesianGrid vertical={false} stroke="#eee" />
              <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fontSize: 11 }} minTickGap={20} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={30} />
              <Tooltip labelFormatter={shortDate} />
              <Legend />
              <Line type="monotone" dataKey="returning" name="Returning" stroke="#0f0c08" strokeWidth={2} dot={false} />
              <Line type="monotone" dataKey="new" name="New" stroke="#c9a24b" strokeWidth={2} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </Section>
      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Customer groups">
          <div className="grid grid-cols-2 gap-2">
            {data.segments.map((s: any) => (
              <Link key={s.key} to={`/admin/customers?segment=${s.key}`} className="flex items-center justify-between rounded-xl border border-stone-200 px-3 py-2.5 hover:border-gold-300">
                <span className="text-sm">{s.label}</span>
                <span className="text-lg font-bold">{s.count}</span>
              </Link>
            ))}
          </div>
        </Section>
        <Section title="How often customers visit">
          <div className="h-56">
            <ResponsiveContainer>
              <BarChart data={data.frequency}>
                <XAxis dataKey="bucket" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={30} />
                <Tooltip />
                <Bar dataKey="customers" name="Customers" fill="#c9a24b" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Section>
      </div>
      <Section title="Haven't visited in a while" subtitle="Good people to invite back with a win-back offer">
        {!data.dormant.length ? (
          <EmptyState icon="🎉" title="Everyone's been in recently" />
        ) : (
          <div className="divide-y divide-stone-100">
            {data.dormant.map((d: any) => (
              <Link key={d.id} to={`/admin/customers/${d.id}`} className="flex items-center justify-between py-2.5 text-sm hover:bg-cream/60">
                <span><b>{d.name}</b> <span className="text-stone-400">{d.customer_code}</span></span>
                <span className="text-stone-500">{d.days} days ago · {d.visits} visits</span>
              </Link>
            ))}
          </div>
        )}
      </Section>
    </div>
  );
}

function CampaignsTab() {
  const { data, isLoading, error } = useQuery({ queryKey: ["report-campaigns"], queryFn: () => api.get<{ items: Campaign[] }>("/analytics/campaigns") });
  if (isLoading) return <PageLoader />;
  if (error || !data) return <ErrorState error={error} />;
  if (!data.items.length) return <Card><EmptyState icon="📣" title="No campaigns have run yet" /></Card>;
  return (
    <Card className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-sm">
        <thead className="border-b border-stone-200 text-left text-xs uppercase tracking-wide text-stone-500">
          <tr>
            <th className="px-4 py-3">Campaign</th><th className="px-3 py-3 text-right">Joined</th><th className="px-3 py-3 text-right">Rewards / entries</th>
            <th className="px-3 py-3 text-right">Used</th><th className="px-3 py-3 text-right">Cost</th><th className="px-3 py-3 text-right">Sales</th><th className="px-4 py-3 text-right">Return</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-stone-100">
          {data.items.map((c) => {
            const m = c.metrics!;
            return (
              <tr key={c.id} className="hover:bg-cream/60">
                <td className="px-4 py-3">
                  <Link to={`/admin/campaigns/${c.id}`} className="flex items-center gap-2 font-medium">
                    <span className="text-lg">{CAMPAIGN_TYPE_META[c.campaign_type]?.icon}</span>{c.name} <Badge status={c.status} />
                  </Link>
                </td>
                <td className="px-3 py-3 text-right">{m.participants}</td>
                <td className="px-3 py-3 text-right">{m.rewards_issued + m.entries}</td>
                <td className="px-3 py-3 text-right">{m.rewards_redeemed} ({m.redemption_rate}%)</td>
                <td className="px-3 py-3 text-right">{rupees(m.total_cost_paise)}</td>
                <td className="px-3 py-3 text-right font-semibold">{rupees(m.attributed_revenue_paise)}</td>
                <td className={cn("px-4 py-3 text-right font-semibold", (m.roi_percent ?? 0) >= 0 ? "text-leaf" : "text-red-600")}>{m.roi_percent != null ? `${m.roi_percent}%` : "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}

function LoyaltyTab() {
  const { data, isLoading, error } = useQuery({ queryKey: ["report-loyalty"], queryFn: () => api.get<any>("/analytics/loyalty") });
  if (isLoading) return <PageLoader />;
  if (error || !data) return <ErrorState error={error} />;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat tone="dark" label="Rewards earned" value={data.rewards_issued} />
        <Stat label="Rewards used" value={data.rewards_redeemed} sub={`${data.redemption_rate_percent}% used`} />
        <Stat label="Cost of rewards" value={rupees(data.loyalty_cost_paise)} />
        <Stat label="Reached first milestone" value={data.customers_reached_first_milestone} sub="customers" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Close to a reward" subtitle="1–2 visits away. A friendly reminder brings them back.">
          {!data.approaching.length ? (
            <EmptyState title="No one is close right now" />
          ) : (
            <div className="divide-y divide-stone-100">
              {data.approaching.map((a: any) => (
                <Link key={a.id} to={`/admin/customers/${a.id}`} className="flex items-center justify-between py-2.5 text-sm hover:bg-cream/60">
                  <span><b>{a.name}</b> <span className="text-stone-400">· {a.visits} visits</span></span>
                  <span className="text-gold-700">{a.visits_to_next} more → {a.next_reward}</span>
                </Link>
              ))}
            </div>
          )}
        </Section>
        <Section title="Most used rewards">
          {!data.most_redeemed.length ? <EmptyState title="No rewards used yet" /> : (
            <div className="space-y-3">
              {data.most_redeemed.map((r: any) => (
                <div key={r.name}>
                  <div className="mb-1 flex justify-between text-sm"><span>{r.name}</span><b>{r.count}</b></div>
                  <ProgressBar value={r.count} max={data.most_redeemed[0].count} />
                </div>
              ))}
            </div>
          )}
        </Section>
      </div>
    </div>
  );
}

export default function Reports() {
  const [tab, setTab] = useState("sales");
  const [range, setRange] = useState("30");
  const to = todayIST();
  const from = addDays(to, -(Number(range) - 1));

  const exportCsv = (kind: string) =>
    downloadFile(`/analytics/export${qs({ kind, date_from: from, date_to: to })}`, `tth-${kind}-${to}.csv`).catch((e) => toast.error(errorText(e)));

  return (
    <div>
      <PageHeader
        title="Reports"
        subtitle="How the shop, customers and campaigns are doing"
        actions={
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => exportCsv("transactions")}><Download className="h-4 w-4" /> Sales CSV</Button>
            <Button variant="outline" size="sm" onClick={() => exportCsv("customers")}><Download className="h-4 w-4" /> Customers CSV</Button>
            <Button variant="outline" size="sm" onClick={() => exportCsv("rewards")}><Download className="h-4 w-4" /> Rewards CSV</Button>
          </div>
        }
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Tabs
          value={tab}
          onChange={setTab}
          options={[
            { value: "sales", label: "Sales" },
            { value: "customers", label: "Customers" },
            { value: "campaigns", label: "Campaigns" },
            { value: "loyalty", label: "Chai Card" },
          ]}
        />
        {(tab === "sales" || tab === "customers") && (
          <div className="flex rounded-full border border-stone-200 bg-white p-1">
            {RANGES.map((r) => (
              <button key={r.id} onClick={() => setRange(r.id)} className={cn("rounded-full px-3 py-1.5 text-sm font-medium", range === r.id ? "bg-ink text-gold-200" : "text-stone-600")}>{r.label}</button>
            ))}
          </div>
        )}
      </div>
      {tab === "sales" && <SalesTab from={from} to={to} />}
      {tab === "customers" && <CustomersTab from={from} to={to} />}
      {tab === "campaigns" && <CampaignsTab />}
      {tab === "loyalty" && <LoyaltyTab />}
    </div>
  );
}
