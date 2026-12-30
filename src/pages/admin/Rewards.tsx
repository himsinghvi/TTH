import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Gift, Plus, Search } from "lucide-react";
import { api, qs } from "../../lib/api";
import { fmtDate, relative } from "../../lib/format";
import { errorText, toast } from "../../lib/toast";
import type { Customer, Product, Reward } from "../../lib/types";
import { Avatar, Badge, Button, Card, EmptyState, ErrorState, Field, Input, Modal, PageHeader, PageLoader, ReasonDialog, Tabs } from "../../components/ui";
import { RewardEditor, type RewardConfig } from "../../components/RewardEditor";

const SOURCE_LABEL: Record<string, string> = {
  LOYALTY: "Chai Card", CAMPAIGN: "Campaign", REFERRAL: "Referral", BIRTHDAY: "Birthday", WIN_BACK: "Win-back",
  DRAW: "Lucky draw", ENGAGEMENT: "Engagement", MANUAL: "Given by owner",
};

export function GrantRewardModal({ onClose, customer }: { onClose: () => void; customer?: { id: string; name: string } }) {
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [cust, setCust] = useState<{ id: string; name: string } | null>(customer ?? null);
  const [reward, setReward] = useState<RewardConfig>({ type: "FREE_PRODUCT", validity_days: 30 });
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const { data: prods } = useQuery({ queryKey: ["products"], queryFn: () => api.get<{ items: Product[] }>("/products") });
  const products = prods?.items ?? [];
  const { data: found } = useQuery({
    queryKey: ["customers-search", q],
    queryFn: () => api.get<{ items: Customer[] }>(`/customers?q=${encodeURIComponent(q)}&limit=6`),
    enabled: q.length >= 2 && !cust,
  });
  const rw = reward.type === "FREE_PRODUCT" && !reward.product_id ? { ...reward, product_id: products[0]?.id } : reward;
  return (
    <Modal
      open
      onClose={onClose}
      title="Give a reward"
      footer={
        <Button className="w-full" size="lg" loading={busy} disabled={!cust || reason.trim().length < 3} onClick={async () => {
          setBusy(true);
          try {
            const r = await api.post<Reward>("/rewards/grant", { customer_id: cust!.id, reward: rw, reason });
            toast.success(`${r.name} added to ${cust!.name}'s wallet`);
            qc.invalidateQueries({ queryKey: ["rewards"] });
            qc.invalidateQueries({ queryKey: ["customer", cust!.id] });
            onClose();
          } catch (e) {
            toast.error(errorText(e));
          } finally {
            setBusy(false);
          }
        }}>Add to wallet</Button>
      }
    >
      <div className="space-y-4">
        {cust ? (
          <div className="flex items-center justify-between rounded-xl border border-stone-200 px-3 py-2">
            <span className="flex items-center gap-2"><Avatar name={cust.name} size="sm" /> {cust.name}</span>
            {!customer && <Button size="sm" variant="ghost" onClick={() => setCust(null)}>Change</Button>}
          </div>
        ) : (
          <Field label="Customer">
            <Input autoFocus placeholder="Search name or mobile" value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="mt-1 divide-y divide-stone-100">
              {found?.items.map((c) => (
                <button key={c.id} type="button" onClick={() => setCust(c)} className="flex w-full items-center gap-2 py-2 text-left text-sm hover:bg-cream">
                  <Avatar name={c.name} size="sm" /> {c.name} <span className="text-stone-400">{c.phone}</span>
                </button>
              ))}
            </div>
          </Field>
        )}
        <RewardEditor products={products} value={rw} onChange={setReward} />
        <Field label="Reason" hint="Kept in the audit log, e.g. 'Apology for late order'"><Input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

export default function Rewards() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [status, setStatus] = useState("AVAILABLE");
  const [q, setQ] = useState("");
  const [revoking, setRevoking] = useState<Reward | null>(null);
  const [granting, setGranting] = useState(false);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["rewards", status, q],
    queryFn: () => api.get<{ items: Reward[]; total: number; counts: Record<string, number> }>(`/rewards${qs({ status, q, limit: 200 })}`),
    placeholderData: keepPreviousData,
  });
  const soon = (r: Reward) => r.expires_at && new Date(r.expires_at).getTime() - Date.now() < 3 * 86400000;

  return (
    <div>
      <PageHeader
        title="Rewards"
        subtitle="Every free item and voucher earned by your customers"
        actions={<Button onClick={() => setGranting(true)}><Plus className="h-4 w-4" /> Give reward</Button>}
      />
      <div className="relative mb-3">
        <Search className="absolute left-3.5 top-3.5 h-5 w-5 text-stone-400" />
        <Input className="pl-11" placeholder="Search customer, mobile or reward" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <Tabs
        className="mb-4"
        value={status}
        onChange={setStatus}
        options={["AVAILABLE", "REDEEMED", "EXPIRED", "REVOKED", "ALL"].map((s) => ({
          value: s,
          label: s === "AVAILABLE" ? "Ready to use" : s === "ALL" ? "All" : s.charAt(0) + s.slice(1).toLowerCase(),
          count: s === "ALL" ? undefined : data?.counts?.[s] ?? 0,
        }))}
      />
      {isLoading ? (
        <PageLoader />
      ) : error ? (
        <ErrorState error={error} onRetry={refetch} />
      ) : !data?.items.length ? (
        <Card><EmptyState icon="🎁" title="No rewards here" text="Rewards appear when customers reach Chai Card milestones or win campaigns." /></Card>
      ) : (
        <Card className="divide-y divide-stone-100">
          {data.items.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gold-50 text-gold-700"><Gift className="h-5 w-5" /></span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{r.name}</span>
                  {status === "ALL" && <Badge status={r.status} />}
                  {r.status === "AVAILABLE" && soon(r) && <Badge status="PAUSED">expires soon</Badge>}
                </div>
                <div className="text-xs text-stone-500">
                  <Link to={`/admin/customers/${r.customer_id}`} className="font-medium text-gold-700">{r.customer_name}</Link>
                  {" · "}{SOURCE_LABEL[r.source] ?? r.source} · earned {relative(r.earned_at)}
                  {r.status === "AVAILABLE" && r.expires_at && ` · valid till ${fmtDate(r.expires_at, { year: undefined })}`}
                  {r.status === "REDEEMED" && ` · used ${relative(r.redeemed_at)}`}
                  {r.revoked_reason && ` · ${r.revoked_reason}`}
                </div>
              </div>
              {r.status === "AVAILABLE" && (
                <div className="flex gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setRevoking(r)}>Revoke</Button>
                  <Button size="sm" onClick={() => nav(`/admin/pos?customer=${r.customer_id}&reward=${r.id}`)}>Use now</Button>
                </div>
              )}
            </div>
          ))}
        </Card>
      )}

      <ReasonDialog
        open={!!revoking}
        onClose={() => setRevoking(null)}
        title={`Revoke ${revoking?.name}?`}
        description={`It will be removed from ${revoking?.customer_name}'s wallet.`}
        confirmLabel="Revoke"
        danger
        onConfirm={async (reason) => {
          try {
            await api.post(`/rewards/${revoking!.id}/revoke`, { reason });
            toast.success("Reward revoked");
            qc.invalidateQueries({ queryKey: ["rewards"] });
          } catch (e) {
            toast.error(errorText(e));
          }
        }}
      />
      {granting && <GrantRewardModal onClose={() => setGranting(false)} />}
    </div>
  );
}
