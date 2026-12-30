import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Area, AreaChart, Bar, BarChart, ResponsiveContainer, Tooltip, XAxis } from "recharts";
import {
  AlertTriangle, ArrowDownRight, ArrowUpRight, Cake, Gift, IndianRupee, Megaphone, QrCode, Receipt, Search, ShoppingBag, Sparkles, Trophy, UserPlus, Users,
} from "lucide-react";
import { api } from "../../lib/api";
import { useOwnerAuth } from "../../lib/auth";
import { fmtTime, greeting, relative, rupees } from "../../lib/format";
import type { Receipt as ReceiptT } from "../../lib/types";
import { Badge, Card, CardHeader, ErrorState, PageLoader, Stat, cn } from "../../components/ui";

interface Overview {
  business: {
    revenue_paise: number; revenue_yesterday_paise: number; transactions: number; transactions_yesterday: number;
    average_bill_paise: number; new_customers: number; returning_customers: number; customers_today: number;
    walk_in_transactions: number; visits: number; total_customers: number;
  };
  engagement: {
    active_loyalty_customers: number; close_to_reward: { id: string; name: string; customer_code: string; visits: number; next_reward: string }[];
    close_to_reward_count: number; rewards_awaiting: number; inactive_7: number; inactive_15: number; inactive_30: number;
  };
  campaigns: { active: { id: string; name: string; campaign_type: string; end_at: string; participants: number }[]; rewards_issued_30d: number; rewards_redeemed_30d: number };
  hourly_revenue: { hour: number; revenue_paise: number }[];
  last_7_days: { date: string; revenue_paise: number; transactions: number }[];
  recent_transactions: ReceiptT[];
  pending_rewards: { id: string; name: string; customer_id: string; customer_name: string; expires_at: string | null }[];
  birthdays: { id: string; name: string; customer_code: string }[];
  top_customers: { id: string; name: string; customer_code: string; visits: number; spend_paise: number }[];
  alerts: { level: string; text: string; link: string }[];
}

function Change({ now, before }: { now: number; before: number }) {
  if (!before) return <span className="text-stone-400">No sales yesterday</span>;
  const pct = Math.round(((now - before) * 100) / before);
  const up = pct >= 0;
  return (
    <span className={cn("inline-flex items-center gap-0.5 font-medium", up ? "text-leaf" : "text-red-600")}>
      {up ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownRight className="h-3.5 w-3.5" />}
      {Math.abs(pct)}% vs yesterday
    </span>
  );
}

export default function Dashboard() {
  const user = useOwnerAuth((s) => s.user);
  const nav = useNavigate();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["overview"],
    queryFn: () => api.get<Overview>("/analytics/overview"),
    refetchInterval: 60_000,
  });

  if (isLoading) return <PageLoader />;
  if (error || !data) return <ErrorState error={error} onRetry={refetch} />;
  const b = data.business;
  const e = data.engagement;

  const quick = [
    { label: "New sale", icon: ShoppingBag, to: "/admin/pos", primary: true },
    { label: "Add customer", icon: UserPlus, to: "/admin/pos?register=1" },
    { label: "Search customer", icon: Search, to: "/admin/customers" },
    { label: "Scan QR", icon: QrCode, to: "/admin/pos?scan=1" },
    { label: "Create campaign", icon: Megaphone, to: "/admin/campaigns/new" },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-stone-500">{greeting()},</p>
          <h1 className="text-2xl font-bold">{user?.name?.split(" ")[0] ?? "Owner"} ☕</h1>
        </div>
      </div>

      {/* Quick actions */}
      <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-5">
        {quick.map((q) => (
          <button
            key={q.label}
            onClick={() => nav(q.to)}
            className={cn(
              "flex flex-col items-center justify-center gap-2 rounded-2xl px-2 py-4 text-center text-sm font-semibold transition",
              q.primary ? "gold-bg text-ink shadow-md col-span-3 sm:col-span-1 flex-row sm:flex-col py-5" : "border border-stone-200 bg-white hover:border-gold-300",
            )}
          >
            <q.icon className={cn("h-6 w-6", q.primary ? "text-ink" : "text-gold-600")} />
            {q.label}
          </button>
        ))}
      </div>

      {/* Alerts */}
      {data.alerts.length > 0 && (
        <div className="flex gap-2 overflow-x-auto no-scrollbar">
          {data.alerts.map((a, i) => (
            <Link
              key={i}
              to={a.link}
              className={cn(
                "flex shrink-0 items-center gap-2 rounded-full px-4 py-2 text-sm font-medium",
                a.level === "warning" ? "bg-amber-100 text-amber-900" : a.level === "success" ? "bg-leaf-light text-leaf" : "bg-white border border-stone-200 text-stone-700",
              )}
            >
              {a.level === "warning" ? <AlertTriangle className="h-4 w-4" /> : <Sparkles className="h-4 w-4" />}
              {a.text}
            </Link>
          ))}
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat tone="dark" label="Today's revenue" value={rupees(b.revenue_paise)} icon={<IndianRupee className="h-5 w-5" />} sub={<Change now={b.revenue_paise} before={b.revenue_yesterday_paise} />} />
        <Stat label="Bills today" value={b.transactions} icon={<Receipt className="h-5 w-5" />} sub={`Avg bill ${rupees(b.average_bill_paise)} · ${b.walk_in_transactions} walk-in`} />
        <Stat label="Customers today" value={b.customers_today} icon={<Users className="h-5 w-5" />} sub={`${b.new_customers} new · ${b.returning_customers} returning`} />
        <Stat label="Rewards waiting" value={e.rewards_awaiting} icon={<Gift className="h-5 w-5" />} sub={`${e.close_to_reward_count} customers 1 visit away`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Revenue chart */}
        <Card className="lg:col-span-2">
          <CardHeader title="Today's revenue by hour" subtitle={`${b.visits} loyalty stamps given today`} />
          <div className="h-56 px-2 pb-3">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.hourly_revenue.map((h) => ({ hour: `${h.hour % 12 || 12}${h.hour < 12 ? "a" : "p"}`, revenue: h.revenue_paise / 100 }))}>
                <defs>
                  <linearGradient id="gold" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#e6b325" stopOpacity={0.5} />
                    <stop offset="100%" stopColor="#e6b325" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <XAxis dataKey="hour" tick={{ fontSize: 11 }} axisLine={false} tickLine={false} interval={1} />
                <Tooltip formatter={(v: number) => [`₹${v}`, "Revenue"]} />
                <Area type="monotone" dataKey="revenue" stroke="#b07a0c" strokeWidth={2} fill="url(#gold)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>

        {/* Last 7 days */}
        <Card>
          <CardHeader title="Last 7 days" subtitle={rupees(data.last_7_days.reduce((s, d) => s + d.revenue_paise, 0)) + " total"} />
          <div className="h-56 px-2 pb-3">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.last_7_days.map((d) => ({ day: new Date(d.date + "T00:00:00").toLocaleDateString("en-IN", { weekday: "short" }), revenue: d.revenue_paise / 100 }))}>
                <XAxis dataKey="day" tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip formatter={(v: number) => [`₹${v}`, "Revenue"]} />
                <Bar dataKey="revenue" fill="#d49b12" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Close to reward */}
        <Card>
          <CardHeader title="One visit from a reward" subtitle="Nudge them with a friendly message" icon={<Sparkles className="h-5 w-5" />} />
          <div className="divide-y divide-stone-100 px-4 pb-3">
            {e.close_to_reward.length === 0 && <p className="py-6 text-center text-sm text-stone-400">Nobody right now</p>}
            {e.close_to_reward.map((c) => (
              <Link key={c.id} to={`/admin/customers/${c.id}`} className="flex items-center justify-between py-2.5 text-sm">
                <span>
                  <span className="font-medium">{c.name}</span>
                  <span className="block text-xs text-stone-500">{c.visits} visits</span>
                </span>
                <Badge className="bg-gold-100 text-gold-800 normal-case">{c.next_reward}</Badge>
              </Link>
            ))}
          </div>
        </Card>

        {/* Engagement */}
        <Card>
          <CardHeader title="Customer engagement" icon={<Users className="h-5 w-5" />} />
          <div className="grid grid-cols-2 gap-2 px-4 pb-4">
            {[
              ["Total customers", b.total_customers, "/admin/customers"],
              ["Active loyalty (30d)", e.active_loyalty_customers, "/admin/customers?segment=REGULAR"],
              ["Away 7+ days", e.inactive_7, "/admin/customers?segment=AT_RISK"],
              ["Away 30+ days", e.inactive_30, "/admin/customers?segment=LOST"],
              ["Rewards issued (30d)", data.campaigns.rewards_issued_30d, "/admin/rewards"],
              ["Rewards redeemed (30d)", data.campaigns.rewards_redeemed_30d, "/admin/rewards?status=REDEEMED"],
            ].map(([label, value, to]) => (
              <Link key={label as string} to={to as string} className="rounded-xl bg-cream px-3 py-2.5 hover:bg-cream-2">
                <div className="text-xl font-bold">{value}</div>
                <div className="text-[11px] text-stone-500">{label}</div>
              </Link>
            ))}
          </div>
        </Card>

        {/* Campaigns + birthdays */}
        <Card>
          <CardHeader
            title="Live campaigns"
            icon={<Megaphone className="h-5 w-5" />}
            action={<Link to="/admin/campaigns" className="text-xs font-semibold text-gold-700">All</Link>}
          />
          <div className="space-y-2 px-4 pb-4">
            {data.campaigns.active.length === 0 && <p className="py-4 text-center text-sm text-stone-400">No live campaigns</p>}
            {data.campaigns.active.map((c) => (
              <Link key={c.id} to={`/admin/campaigns/${c.id}`} className="flex items-center justify-between rounded-xl border border-stone-100 px-3 py-2 text-sm hover:border-gold-300">
                <span className="truncate font-medium">{c.name}</span>
                <span className="shrink-0 text-xs text-stone-500">{c.participants} joined</span>
              </Link>
            ))}
            {data.birthdays.length > 0 && (
              <div className="mt-3 rounded-xl bg-pink-50 px-3 py-2.5 text-sm">
                <div className="flex items-center gap-1.5 font-semibold text-pink-700">
                  <Cake className="h-4 w-4" /> Birthdays today
                </div>
                {data.birthdays.map((c) => (
                  <Link key={c.id} to={`/admin/customers/${c.id}`} className="block text-pink-900 underline-offset-2 hover:underline">
                    {c.name}
                  </Link>
                ))}
              </div>
            )}
          </div>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Recent */}
        <Card className="lg:col-span-2">
          <CardHeader title="Recent bills" action={<Link to="/admin/sales" className="text-xs font-semibold text-gold-700">View all</Link>} />
          <div className="divide-y divide-stone-100 px-4 pb-2">
            {data.recent_transactions.map((t) => (
              <Link key={t.id} to={`/admin/sales/${t.id}`} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <div className="truncate font-medium">{t.customer?.name ?? "Walk-in"}</div>
                  <div className="truncate text-xs text-stone-500">
                    {t.items.map((i) => `${i.name} ×${i.quantity}`).join(", ")}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className={cn("font-semibold", t.transaction_status !== "COMPLETED" && "line-through text-stone-400")}>{rupees(t.total_paise)}</div>
                  <div className="text-[11px] text-stone-400">{fmtTime(t.completed_at)} · {relative(t.completed_at)}</div>
                </div>
              </Link>
            ))}
          </div>
        </Card>

        {/* Top customers */}
        <Card>
          <CardHeader title="Top 10 loyal customers" icon={<Trophy className="h-5 w-5" />} />
          <ol className="px-4 pb-3">
            {data.top_customers.map((c, i) => (
              <li key={c.id}>
                <Link to={`/admin/customers/${c.id}`} className="flex items-center gap-3 py-1.5 text-sm">
                  <span className={cn("flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-bold", i < 3 ? "gold-bg text-ink" : "bg-stone-100 text-stone-500")}>{i + 1}</span>
                  <span className="flex-1 truncate">{c.name}</span>
                  <span className="text-xs text-stone-500">{c.visits} visits</span>
                </Link>
              </li>
            ))}
          </ol>
        </Card>
      </div>
    </div>
  );
}
