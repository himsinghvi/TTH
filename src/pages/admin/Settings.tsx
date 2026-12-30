import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Star, Trash2 } from "lucide-react";
import { api } from "../../lib/api";
import { useOwnerAuth } from "../../lib/auth";
import { fmtDateTime, relative } from "../../lib/format";
import { errorText, toast } from "../../lib/toast";
import type { Product } from "../../lib/types";
import { Button, Card, CardHeader, EmptyState, ErrorState, Field, Input, PageHeader, PageLoader, Tabs, Textarea, Toggle } from "../../components/ui";
import { RewardEditor } from "../../components/RewardEditor";

interface ShopSettings {
  id: string; name: string; phone: string | null; address: string | null; template_keys: string[];
  settings: {
    tagline: string; receipt_footer: string; whatsapp_number: string; public_url: string;
    segments: { regular_min_visits: number; vip_min_spend_paise: number; at_risk_days: number; lost_days: number; favourite_share_percent: number };
    templates: Record<string, string>;
  };
}
interface Program {
  id: string; name: string; description: string | null; minimum_bill_paise: number; max_visits_per_day: number | null;
  repeat_cycle_enabled: boolean; reward_validity_days: number | null; milestones: { visit: number; reward: any; reward_name?: string }[]; is_active: boolean;
}

const TEMPLATE_LABEL: Record<string, string> = {
  WELCOME: "Welcome (after registration)", ONE_MORE_VISIT: "One visit away from a reward", REWARD_READY: "Reward unlocked",
  BIRTHDAY: "Birthday wish", WIN_BACK: "We miss you", REFERRAL_DONE: "Referral completed", REWARD_EXPIRING: "Reward expiring soon",
};
const num = (s: string) => Number(s.replace(/[^\d]/g, "") || 0);

function ShopTab({ data }: { data: ShopSettings }) {
  const qc = useQueryClient();
  const [f, setF] = useState(data);
  const [busy, setBusy] = useState(false);
  useEffect(() => setF(data), [data]);
  const s = f.settings;
  const setS = (patch: Partial<ShopSettings["settings"]>) => setF({ ...f, settings: { ...s, ...patch } });
  const save = async () => {
    setBusy(true);
    try {
      await api.patch("/settings", { name: f.name, phone: f.phone, address: f.address, settings: f.settings });
      toast.success("Settings saved");
      qc.invalidateQueries({ queryKey: ["settings"] });
      qc.invalidateQueries({ queryKey: ["portal-shop"] });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4">
      <Card className="space-y-4 p-5">
        <h3 className="font-semibold">Shop details</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Shop name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Phone"><Input value={f.phone ?? ""} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
          <Field label="Address" className="sm:col-span-2"><Input value={f.address ?? ""} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
          <Field label="Tagline"><Input value={s.tagline} onChange={(e) => setS({ tagline: e.target.value })} /></Field>
          <Field label="Receipt footer"><Input value={s.receipt_footer} onChange={(e) => setS({ receipt_footer: e.target.value })} /></Field>
          <Field
            label="Public app address"
            className="sm:col-span-2"
            hint={`Used in QR cards and invite links so customers' phones can open them, e.g. https://tth.example.in or http://192.168.1.20:8000 on shop Wi-Fi. Empty = ${window.location.origin}`}
          >
            <Input placeholder={window.location.origin} value={s.public_url ?? ""} onChange={(e) => setS({ public_url: e.target.value.trim() })} />
          </Field>
        </div>
      </Card>
      <Card className="space-y-4 p-5">
        <div>
          <h3 className="font-semibold">Customer groups</h3>
          <p className="text-sm text-stone-500">These rules decide who counts as Regular, VIP, At risk or Lost.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Regular after (visits)"><Input inputMode="numeric" value={s.segments.regular_min_visits} onChange={(e) => setS({ segments: { ...s.segments, regular_min_visits: num(e.target.value) } })} /></Field>
          <Field label="VIP when total spend reaches (₹)"><Input inputMode="numeric" value={s.segments.vip_min_spend_paise / 100} onChange={(e) => setS({ segments: { ...s.segments, vip_min_spend_paise: num(e.target.value) * 100 } })} /></Field>
          <Field label="At risk after no visit for (days)"><Input inputMode="numeric" value={s.segments.at_risk_days} onChange={(e) => setS({ segments: { ...s.segments, at_risk_days: num(e.target.value) } })} /></Field>
          <Field label="Lost after no visit for (days)"><Input inputMode="numeric" value={s.segments.lost_days} onChange={(e) => setS({ segments: { ...s.segments, lost_days: num(e.target.value) } })} /></Field>
          <Field label="Chai Lover / Coffee Fan when share of orders is at least (%)"><Input inputMode="numeric" value={s.segments.favourite_share_percent} onChange={(e) => setS({ segments: { ...s.segments, favourite_share_percent: Math.min(100, num(e.target.value)) } })} /></Field>
        </div>
      </Card>
      <div className="flex justify-end"><Button size="lg" loading={busy} onClick={save}>Save changes</Button></div>
    </div>
  );
}

function LoyaltyTab() {
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ["loyalty-programs"], queryFn: () => api.get<{ items: Program[] }>("/loyalty/programs") });
  const { data: prods } = useQuery({ queryKey: ["products"], queryFn: () => api.get<{ items: Product[] }>("/products") });
  const [p, setP] = useState<Program | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (data?.items[0]) setP(structuredClone(data.items[0]));
  }, [data]);
  if (isLoading) return <PageLoader />;
  if (error) return <ErrorState error={error} />;
  if (!p) return <Card><EmptyState title="No loyalty program set up" /></Card>;
  const products = prods?.items ?? [];

  const save = async () => {
    setBusy(true);
    try {
      await api.patch(`/loyalty/programs/${p.id}`, {
        name: p.name, description: p.description, minimum_bill_paise: p.minimum_bill_paise, max_visits_per_day: p.max_visits_per_day,
        repeat_cycle_enabled: p.repeat_cycle_enabled, reward_validity_days: p.reward_validity_days, is_active: p.is_active,
        milestones: p.milestones.map(({ visit, reward }) => ({ visit, reward })),
      });
      toast.success("Chai Card updated. Existing stamps are kept.");
      qc.invalidateQueries({ queryKey: ["loyalty-programs"] });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card className="space-y-4 p-5">
        <Toggle checked={p.is_active} onChange={(v) => setP({ ...p, is_active: v })} label="Chai Card loyalty is on" description="When off, bills don't earn stamps. Existing rewards stay in wallets." />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Program name"><Input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></Field>
          <Field label="Minimum bill for a stamp (₹)"><Input inputMode="numeric" value={p.minimum_bill_paise / 100} onChange={(e) => setP({ ...p, minimum_bill_paise: num(e.target.value) * 100 })} /></Field>
          <Field label="Max stamps per customer per day"><Input inputMode="numeric" value={p.max_visits_per_day ?? ""} onChange={(e) => setP({ ...p, max_visits_per_day: num(e.target.value) || null })} /></Field>
          <Field label="Rewards valid for (days)" hint="Empty = never expire"><Input inputMode="numeric" value={p.reward_validity_days ?? ""} onChange={(e) => setP({ ...p, reward_validity_days: num(e.target.value) || null })} /></Field>
        </div>
        <Toggle
          checked={p.repeat_cycle_enabled}
          onChange={(v) => setP({ ...p, repeat_cycle_enabled: v })}
          label="Start a new card after the last milestone"
          description={`After visit ${Math.max(...p.milestones.map((m) => m.visit), 0)}, the card restarts so customers keep earning.`}
        />
      </Card>
      {p.milestones.map((m, i) => (
        <Card key={i} className="p-5">
          <div className="mb-3 flex items-center gap-3">
            <span className="font-semibold">🎟️ Reward at visit</span>
            <Input className="w-20" inputMode="numeric" value={m.visit || ""} onChange={(e) => {
              const ms = [...p.milestones];
              ms[i] = { ...m, visit: num(e.target.value) };
              setP({ ...p, milestones: ms });
            }} />
            <Button className="ml-auto" size="sm" variant="ghost" disabled={p.milestones.length === 1} onClick={() => setP({ ...p, milestones: p.milestones.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" /></Button>
          </div>
          <RewardEditor products={products} value={m.reward ?? {}} onChange={(rw) => {
            const ms = [...p.milestones];
            ms[i] = { ...m, reward: rw };
            setP({ ...p, milestones: ms });
          }} />
        </Card>
      ))}
      <div className="flex flex-wrap justify-between gap-2">
        <Button variant="outline" onClick={() => setP({ ...p, milestones: [...p.milestones, { visit: Math.max(0, ...p.milestones.map((m) => m.visit)) + 5, reward: { type: "FREE_PRODUCT", product_id: products[0]?.id } }] })}>
          <Plus className="h-4 w-4" /> Add milestone
        </Button>
        <Button size="lg" loading={busy} onClick={save}>Save Chai Card</Button>
      </div>
    </div>
  );
}

function TemplatesTab({ data }: { data: ShopSettings }) {
  const qc = useQueryClient();
  const [t, setT] = useState(data.settings.templates);
  const [busy, setBusy] = useState(false);
  useEffect(() => setT(data.settings.templates), [data]);
  return (
    <div className="space-y-4">
      <p className="rounded-xl bg-cream px-4 py-3 text-sm text-stone-600">
        Placeholders: <code>{"{name}"}</code> first name · <code>{"{reward}"}</code> reward name · <code>{"{code}"}</code> card number · <code>{"{referral_code}"}</code> bring-a-friend code (their mobile number)
      </p>
      {data.template_keys.map((k) => (
        <Card key={k} className="p-5">
          <Field label={TEMPLATE_LABEL[k] ?? k}><Textarea value={t[k] ?? ""} onChange={(e) => setT({ ...t, [k]: e.target.value })} /></Field>
        </Card>
      ))}
      <div className="flex justify-end">
        <Button size="lg" loading={busy} onClick={async () => {
          setBusy(true);
          try {
            await api.patch("/settings", { settings: { templates: t } });
            toast.success("Messages saved");
            qc.invalidateQueries({ queryKey: ["settings"] });
          } catch (e) {
            toast.error(errorText(e));
          } finally {
            setBusy(false);
          }
        }}>Save messages</Button>
      </div>
    </div>
  );
}

function AccountTab() {
  const { user } = useOwnerAuth();
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Card className="max-w-lg space-y-4 p-5">
      <div>
        <h3 className="font-semibold">{user?.name}</h3>
        <p className="text-sm text-stone-500">{user?.email}</p>
      </div>
      <Field label="Current password"><Input type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" /></Field>
      <Field label="New password" hint="At least 8 characters"><Input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" /></Field>
      <Button loading={busy} disabled={!cur || next.length < 8} onClick={async () => {
        setBusy(true);
        try {
          await api.post("/auth/change-password", { current_password: cur, new_password: next });
          toast.success("Password changed");
          setCur("");
          setNext("");
        } catch (e) {
          toast.error(errorText(e));
        } finally {
          setBusy(false);
        }
      }}>Change password</Button>
    </Card>
  );
}

function FeedbackTab() {
  const { data, isLoading } = useQuery({ queryKey: ["feedback"], queryFn: () => api.get<{ average: number | null; items: { id: string; rating: number; comment: string | null; customer_id: string; customer_name: string; created_at: string }[] }>("/feedback") });
  if (isLoading) return <PageLoader />;
  return (
    <Card>
      <CardHeader title="Customer feedback" subtitle={data?.average != null ? `Average rating ${data.average} / 5` : undefined} />
      {!data?.items.length ? <EmptyState icon="💬" title="No feedback yet" text="Customers can rate their visit from the customer app." /> : (
        <div className="divide-y divide-stone-100">
          {data.items.map((f) => (
            <div key={f.id} className="px-5 py-3">
              <div className="flex items-center justify-between">
                <Link to={`/admin/customers/${f.customer_id}`} className="font-medium">{f.customer_name}</Link>
                <span className="flex">{Array.from({ length: 5 }, (_, i) => <Star key={i} className={i < f.rating ? "h-4 w-4 fill-gold-500 text-gold-500" : "h-4 w-4 text-stone-300"} />)}</span>
              </div>
              {f.comment && <p className="mt-1 text-sm text-stone-600">{f.comment}</p>}
              <p className="text-xs text-stone-400">{relative(f.created_at)}</p>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function AuditTab() {
  const { data, isLoading } = useQuery({ queryKey: ["audit"], queryFn: () => api.get<{ items: { id: string; action: string; entity_type: string; details: any; actor_name: string | null; created_at: string }[] }>("/audit-logs?limit=200") });
  if (isLoading) return <PageLoader />;
  return (
    <Card>
      <CardHeader title="Activity log" subtitle="Every important change: cancelled bills, reward changes, campaign edits, settings" />
      <div className="divide-y divide-stone-100">
        {data?.items.map((a) => (
          <div key={a.id} className="flex items-start justify-between gap-3 px-5 py-2.5 text-sm">
            <div className="min-w-0">
              <div className="font-medium">{a.action.replaceAll("_", " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}</div>
              <div className="truncate text-xs text-stone-500">
                {a.details?.reason ?? a.details?.name ?? a.details?.invoice ?? (a.details ? Object.entries(a.details).filter(([, v]) => typeof v !== "object").slice(0, 3).map(([k, v]) => `${k}: ${v}`).join(" · ") : "")}
              </div>
            </div>
            <div className="shrink-0 text-right text-xs text-stone-400">{a.actor_name ?? "System"}<br />{fmtDateTime(a.created_at)}</div>
          </div>
        ))}
      </div>
    </Card>
  );
}

export default function Settings() {
  const [tab, setTab] = useState("shop");
  const { data, isLoading, error } = useQuery({ queryKey: ["settings"], queryFn: () => api.get<ShopSettings>("/settings") });
  return (
    <div>
      <PageHeader title="Settings" subtitle="Shop details, Chai Card rules, message wording and your account" />
      <Tabs
        className="mb-4"
        value={tab}
        onChange={setTab}
        options={[
          { value: "shop", label: "Shop" },
          { value: "loyalty", label: "Chai Card" },
          { value: "templates", label: "Messages" },
          { value: "feedback", label: "Feedback" },
          { value: "audit", label: "Activity log" },
          { value: "account", label: "Account" },
        ]}
      />
      {isLoading ? <PageLoader /> : error || !data ? <ErrorState error={error} /> : (
        <>
          {tab === "shop" && <ShopTab data={data} />}
          {tab === "loyalty" && <LoyaltyTab />}
          {tab === "templates" && <TemplatesTab data={data} />}
          {tab === "feedback" && <FeedbackTab />}
          {tab === "audit" && <AuditTab />}
          {tab === "account" && <AccountTab />}
        </>
      )}
    </div>
  );
}
