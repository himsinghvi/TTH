import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft, Cake, Edit3, Gift, History, IdCard, MessageCircle, Minus, Plus, ShoppingBag, Trash2, Users,
} from "lucide-react";
import { api } from "../../lib/api";
import { fmtDate, fmtDateTime, fmtPhone, rupees } from "../../lib/format";
import { errorText, toast } from "../../lib/toast";
import type { CustomerSummary, Product, Receipt, Reward } from "../../lib/types";
import {
  Avatar, Badge, Button, Card, CardHeader, EmptyState, ErrorState, Field, Input, Modal, PageLoader, ReasonDialog, SegmentBadge, Select, Stat, Tabs, Textarea, Toggle, cn,
} from "../../components/ui";
import { StampCard } from "../../components/StampCard";
import { RewardCard } from "../../components/RewardCard";

interface Profile extends CustomerSummary {
  favourite_products: { name: string; quantity: number }[];
  rewards: Reward[];
  campaigns: { campaign_id: string; name: string; campaign_type: string; status: string; visits: number; joined_at: string }[];
  referred_by: { id: string; name: string; status: string } | null;
  referrals: { id: string; name: string; status: string; created_at: string }[];
  draw_entries: { code: string; status: string; campaign_id: string; created_at: string }[];
  feedback: { rating: number; comment: string | null; created_at: string }[];
  whatsapp_link: string;
}

interface LedgerEvent {
  id: string; event_type: string; visit_delta: number; visit_number: number; milestone: number | null; description: string | null; created_at: string;
}

function EditModal({ customer, open, onClose, onSaved }: { customer: Profile; open: boolean; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    name: customer.name, phone: customer.phone, date_of_birth: customer.date_of_birth ?? "",
    preferred_product_id: customer.preferred_product_id ?? "", whatsapp_opt_in: customer.whatsapp_opt_in, notes: customer.notes ?? "",
  });
  const [busy, setBusy] = useState(false);
  const { data: products } = useQuery({ queryKey: ["products"], queryFn: () => api.get<{ items: Product[] }>("/products"), enabled: open });
  const save = async () => {
    setBusy(true);
    try {
      await api.patch(`/customers/${customer.id}`, { ...form, date_of_birth: form.date_of_birth || null, preferred_product_id: form.preferred_product_id || null });
      toast.success("Customer updated");
      onSaved();
      onClose();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="Edit customer" footer={<Button className="w-full" size="lg" loading={busy} onClick={save}>Save changes</Button>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label="Mobile"><Input inputMode="numeric" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
        <Field label="Birthday"><Input type="date" value={form.date_of_birth} onChange={(e) => setForm({ ...form, date_of_birth: e.target.value })} /></Field>
        <Field label="Favourite item">
          <Select value={form.preferred_product_id} onChange={(e) => setForm({ ...form, preferred_product_id: e.target.value })}>
            <option value="">—</option>
            {products?.items.map((p) => <option key={p.id} value={p.id}>{p.name} (₹{p.selling_price_paise / 100})</option>)}
          </Select>
        </Field>
        <div className="sm:col-span-2 rounded-xl bg-cream px-4 py-3">
          <Toggle checked={form.whatsapp_opt_in} onChange={(v) => setForm({ ...form, whatsapp_opt_in: v })} label="WhatsApp messages allowed" description="Consent change is time-stamped." />
        </div>
        <Field label="Notes" className="sm:col-span-2"><Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="e.g. less sugar, comes at 8am" /></Field>
      </div>
    </Modal>
  );
}

function AdjustModal({ customer, open, onClose, onSaved }: { customer: Profile; open: boolean; onClose: () => void; onSaved: () => void }) {
  const [delta, setDelta] = useState(1);
  const [reason, setReason] = useState("Sync with physical stamp card");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ rewards_earned: string[] }>("/loyalty/adjustments", { customer_id: customer.id, delta, reason });
      toast.success(r.rewards_earned.length ? `Visits adjusted · unlocked ${r.rewards_earned.join(", ")}` : "Visits adjusted");
      onSaved();
      onClose();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="Adjust loyalty visits" size="sm" footer={<Button className="w-full" loading={busy} disabled={reason.trim().length < 3 || delta === 0} onClick={save}>Save adjustment</Button>}>
      <p className="mb-4 text-sm text-stone-600">Use this to match a paper stamp card or to fix a mistake. Every change is kept in the loyalty history.</p>
      <div className="mb-4 flex items-center justify-center gap-4">
        <Button variant="outline" size="lg" onClick={() => setDelta(delta - 1)} aria-label="Remove"><Minus className="h-5 w-5" /></Button>
        <span className={cn("w-20 text-center text-3xl font-bold", delta > 0 ? "text-leaf" : delta < 0 ? "text-red-600" : "")}>{delta > 0 ? `+${delta}` : delta}</span>
        <Button variant="outline" size="lg" onClick={() => setDelta(delta + 1)} aria-label="Add"><Plus className="h-5 w-5" /></Button>
      </div>
      <Field label="Reason"><Input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
    </Modal>
  );
}

export default function CustomerProfile() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [tab, setTab] = useState<"bills" | "rewards" | "campaigns" | "ledger">("bills");
  const [editOpen, setEditOpen] = useState(false);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [revoke, setRevoke] = useState<Reward | null>(null);

  const { data: c, isLoading, error, refetch } = useQuery({ queryKey: ["customer", id], queryFn: () => api.get<Profile>(`/customers/${id}`) });
  const { data: txns } = useQuery({ queryKey: ["customer-txns", id], queryFn: () => api.get<{ items: Receipt[] }>(`/customers/${id}/transactions`) });
  const { data: ledger } = useQuery({
    queryKey: ["customer-ledger", id],
    queryFn: () => api.get<{ events: LedgerEvent[] }>(`/customers/${id}/loyalty`),
    enabled: tab === "ledger",
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["customer", id] });
    qc.invalidateQueries({ queryKey: ["customer-ledger", id] });
    qc.invalidateQueries({ queryKey: ["customer-txns", id] });
  };

  if (isLoading) return <PageLoader />;
  if (error || !c) return <ErrorState error={error} onRetry={refetch} />;

  return (
    <div className="space-y-5">
      <Link to="/admin/customers" className="inline-flex items-center gap-1 text-sm text-stone-500 hover:text-ink">
        <ArrowLeft className="h-4 w-4" /> Customers
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-4">
          <Avatar name={c.name} size="lg" />
          <div>
            <h1 className="text-2xl font-bold">{c.name}</h1>
            <div className="text-sm text-stone-500">{c.phone} · {c.customer_code} · since {fmtDate(c.created_at)}</div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {c.segments.map((s) => <SegmentBadge key={s} segment={s} />)}
              {c.whatsapp_opt_in ? <Badge className="bg-leaf-light text-leaf normal-case">WhatsApp ✓</Badge> : <Badge className="normal-case">No WhatsApp consent</Badge>}
              {c.deletion_requested_at && <Badge className="bg-red-100 text-red-700 normal-case">Asked to delete data</Badge>}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="lg" onClick={() => nav(`/admin/pos?customer=${c.id}`)}><ShoppingBag className="h-5 w-5" /> New sale</Button>
          <a href={c.whatsapp_link} target="_blank" rel="noreferrer"><Button size="lg" variant="success"><MessageCircle className="h-5 w-5" /> WhatsApp</Button></a>
          <Button size="lg" variant="outline" onClick={() => nav(`/admin/customers/${c.id}/card`)}><IdCard className="h-5 w-5" /> QR card</Button>
          <Button size="lg" variant="outline" onClick={() => setEditOpen(true)}><Edit3 className="h-5 w-5" /> Edit</Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Lifetime visits" value={c.stats.transactions} sub={`${c.stats.loyalty_visits} loyalty stamps`} />
        <Stat label="Total spend" value={rupees(c.stats.total_spend_paise)} sub={`Avg bill ${rupees(c.stats.average_bill_paise)}`} />
        <Stat label="Last visit" value={c.stats.days_since_last_visit === 0 ? "Today" : c.stats.days_since_last_visit != null ? `${c.stats.days_since_last_visit}d ago` : "—"} sub={c.stats.last_visit_at ? fmtDateTime(c.stats.last_visit_at) : "No purchases yet"} />
        <Stat label="Rewards ready" value={c.available_rewards.length} sub={`${c.rewards.filter((r) => r.status === "REDEEMED").length} redeemed so far`} />
      </div>

      <div className="grid gap-5 lg:grid-cols-[380px_1fr]">
        <div className="space-y-4">
          {c.loyalty && <StampCard progress={c.loyalty} />}
          <Button variant="outline" className="w-full" onClick={() => setAdjustOpen(true)}>Adjust visits / sync paper card</Button>

          <Card>
            <CardHeader title="Preferences" icon={<Cake className="h-5 w-5" />} />
            <div className="space-y-2 px-5 pb-4 text-sm">
              <div className="flex justify-between"><span className="text-stone-500">Birthday</span><span>{c.date_of_birth ? fmtDate(c.date_of_birth) : "—"}</span></div>
              <div className="flex justify-between"><span className="text-stone-500">Favourite</span><span>{c.preferred_product_name ?? "—"}</span></div>
              <div className="flex justify-between"><span className="text-stone-500">Most bought</span><span className="text-right">{c.favourite_products.map((f) => `${f.name} (${f.quantity})`).join(", ") || "—"}</span></div>
              {c.notes && <div className="rounded-lg bg-cream px-3 py-2 text-stone-700">{c.notes}</div>}
            </div>
          </Card>

          <Card>
            <CardHeader title="Referrals" icon={<Users className="h-5 w-5" />} subtitle={`Referral code: ${fmtPhone(c.referral_code)} (mobile number)`} />
            <div className="space-y-1.5 px-5 pb-4 text-sm">
              <div className="mb-2 grid grid-cols-2 gap-2 text-center">
                <div className="rounded-xl bg-cream px-2 py-2">
                  <div className="text-xl font-bold">{c.referral_counts.total}</div>
                  <div className="text-[11px] text-stone-500">Friends joined</div>
                </div>
                <div className="rounded-xl bg-cream px-2 py-2">
                  <div className="text-xl font-bold">{c.referral_counts.completed}</div>
                  <div className="text-[11px] text-stone-500">Made first purchase</div>
                </div>
              </div>
              {c.referred_by && (
                <div>Referred by <Link className="font-medium text-gold-700" to={`/admin/customers/${c.referred_by.id}`}>{c.referred_by.name}</Link> <Badge status={c.referred_by.status} /></div>
              )}
              {c.referrals.length === 0 && <p className="text-stone-400">No one has joined with their number yet</p>}
              {c.referrals.map((r) => (
                <div key={r.id} className="flex items-center justify-between">
                  <Link to={`/admin/customers/${r.id}`} className="font-medium">{r.name}</Link>
                  <Badge status={r.status} />
                </div>
              ))}
            </div>
          </Card>

          <button onClick={() => setDeleteOpen(true)} className="flex items-center gap-1.5 text-sm text-red-600 hover:underline">
            <Trash2 className="h-4 w-4" /> Delete customer data
          </button>
        </div>

        <div className="space-y-4">
          <Tabs
            value={tab}
            onChange={setTab}
            options={[
              { value: "bills", label: "Purchases", count: txns?.items.length },
              { value: "rewards", label: "Rewards", count: c.rewards.length },
              { value: "campaigns", label: "Campaigns", count: c.campaigns.length },
              { value: "ledger", label: "Loyalty history" },
            ]}
          />

          {tab === "bills" && (
            <Card className="divide-y divide-stone-100">
              {!txns?.items.length && <EmptyState icon="🧾" title="No purchases yet" />}
              {txns?.items.map((t) => (
                <Link key={t.id} to={`/admin/sales/${t.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-cream/60">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{t.items.map((i) => `${i.name} ×${i.quantity}`).join(", ")}</div>
                    <div className="text-xs text-stone-500">{fmtDateTime(t.completed_at)} · {t.invoice_number} · {t.payment_method}</div>
                  </div>
                  <div className="text-right">
                    <div className={cn("font-semibold", t.transaction_status !== "COMPLETED" && "text-stone-400 line-through")}>{rupees(t.total_paise)}</div>
                    {t.discount_paise > 0 && <div className="text-[11px] text-leaf">saved {rupees(t.discount_paise)}</div>}
                    {t.transaction_status !== "COMPLETED" && <Badge status={t.transaction_status} />}
                  </div>
                </Link>
              ))}
            </Card>
          )}

          {tab === "rewards" && (
            <div className="space-y-2">
              {!c.rewards.length && <Card><EmptyState icon="🎁" title="No rewards yet" text="Rewards appear here automatically at milestones and campaigns." /></Card>}
              {c.rewards.map((r) => (
                <RewardCard
                  key={r.id}
                  reward={r}
                  action={
                    r.status === "AVAILABLE" ? (
                      <div className="flex gap-1.5">
                        <Button size="sm" onClick={() => nav(`/admin/pos?customer=${c.id}&reward=${r.id}`)}><Gift className="h-4 w-4" /> Redeem</Button>
                        <Button size="sm" variant="ghost" onClick={() => setRevoke(r)}>Revoke</Button>
                      </div>
                    ) : undefined
                  }
                />
              ))}
            </div>
          )}

          {tab === "campaigns" && (
            <Card className="divide-y divide-stone-100">
              {!c.campaigns.length && <EmptyState icon="📣" title="Not part of any campaign yet" />}
              {c.campaigns.map((cp) => (
                <Link key={cp.campaign_id} to={`/admin/campaigns/${cp.campaign_id}`} className="flex items-center justify-between px-4 py-3 text-sm hover:bg-cream/60">
                  <div>
                    <div className="font-medium">{cp.name}</div>
                    <div className="text-xs text-stone-500">Joined {fmtDate(cp.joined_at)}{cp.campaign_type === "VISIT_BASED" ? ` · ${cp.visits} campaign visits` : ""}</div>
                  </div>
                  <Badge status={cp.status} />
                </Link>
              ))}
              {c.draw_entries.length > 0 && (
                <div className="px-4 py-3 text-sm">
                  <div className="mb-1 font-medium">Lucky draw entries</div>
                  <div className="flex flex-wrap gap-1.5">{c.draw_entries.map((d) => <Badge key={d.code} status={d.status}>{d.code}</Badge>)}</div>
                </div>
              )}
            </Card>
          )}

          {tab === "ledger" && (
            <Card className="divide-y divide-stone-100">
              {!ledger?.events.length && <EmptyState icon={<History />} title="No loyalty activity yet" />}
              {ledger?.events.map((e) => (
                <div key={e.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                  <span className={cn("flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold", e.visit_delta > 0 ? "bg-leaf-light text-leaf" : "bg-red-100 text-red-700")}>
                    {e.visit_delta > 0 ? "+1" : "−1"}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">
                      {e.event_type.replace("_", " ").toLowerCase().replace(/^\w/, (x) => x.toUpperCase())} · visit {e.visit_number}
                      {e.milestone ? <span className="ml-1.5 text-gold-700">🎁 milestone</span> : null}
                    </div>
                    <div className="truncate text-xs text-stone-500">{e.description}</div>
                  </div>
                  <span className="text-xs text-stone-400">{fmtDateTime(e.created_at)}</span>
                </div>
              ))}
            </Card>
          )}
        </div>
      </div>

      <EditModal key={c.id + String(editOpen)} customer={c} open={editOpen} onClose={() => setEditOpen(false)} onSaved={refresh} />
      <AdjustModal customer={c} open={adjustOpen} onClose={() => setAdjustOpen(false)} onSaved={refresh} />
      <ReasonDialog
        open={!!revoke}
        onClose={() => setRevoke(null)}
        title={`Revoke "${revoke?.name}"?`}
        description="The customer will no longer be able to use this reward."
        confirmLabel="Revoke reward"
        danger
        onConfirm={async (reason) => {
          try {
            await api.post(`/rewards/${revoke!.id}/revoke`, { reason });
            toast.success("Reward revoked");
            refresh();
          } catch (e) {
            toast.error(errorText(e));
          }
        }}
      />
      <ReasonDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Delete this customer's data?"
        description="Name, phone and birthday are erased and unused rewards are cancelled. Past bills stay for accounts, without personal details. This cannot be undone."
        confirmLabel="Delete data"
        danger
        requireReason={false}
        onConfirm={async () => {
          try {
            await api.del(`/customers/${c.id}`);
            toast.success("Customer data deleted");
            nav("/admin/customers");
          } catch (e) {
            toast.error(errorText(e));
          }
        }}
      />
    </div>
  );
}
