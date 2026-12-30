import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, Megaphone, Pause, Pencil, Play, Plus, Send, Trash2, Trophy } from "lucide-react";
import { api } from "../../lib/api";
import { fmtDate, fmtDateTime, relative, rupees } from "../../lib/format";
import { errorText, toast } from "../../lib/toast";
import type { Campaign, Customer } from "../../lib/types";
import { CAMPAIGN_TYPE_META } from "../../lib/types";
import { Avatar, Badge, Button, Card, CardHeader, EmptyState, ErrorState, Field, Input, Modal, PageLoader, Stat, Tabs, Textarea, cn } from "../../components/ui";

type Detail = Campaign & { versions: { version: number; created_at: string }[] };
interface Participant { customer_id: string; name: string; customer_code: string; visits: number; joined_at: string }
type Entries =
  | { kind: "DRAW"; items: { id: string; code: string; status: string; customer_id: string; name: string; customer_code: string; created_at: string }[] }
  | { kind: "ENTRY"; items: { id: string; text: string; winner: boolean; source: string; customer_id: string; name: string | null; created_at: string }[] };

function AddEntryModal({ campaign, onClose }: { campaign: Campaign; onClose: () => void }) {
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [cust, setCust] = useState<Customer | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const { data } = useQuery({
    queryKey: ["customers-search", q],
    queryFn: () => api.get<{ items: Customer[] }>(`/customers?q=${encodeURIComponent(q)}&limit=6`),
    enabled: q.length >= 2 && !cust,
  });
  return (
    <Modal
      open
      onClose={onClose}
      title="Add an entry from the counter"
      footer={
        <Button className="w-full" size="lg" disabled={!cust || text.trim().length < 2} loading={busy} onClick={async () => {
          setBusy(true);
          try {
            await api.post(`/campaigns/${campaign.id}/entries`, { customer_id: cust!.id, text });
            toast.success("Entry added");
            qc.invalidateQueries({ queryKey: ["campaign-entries", campaign.id] });
            onClose();
          } catch (e) {
            toast.error(errorText(e));
          } finally {
            setBusy(false);
          }
        }}>Add entry</Button>
      }
    >
      <div className="space-y-4">
        <p className="rounded-xl bg-cream px-3 py-2 text-sm">{campaign.rules.prompt}</p>
        {cust ? (
          <div className="flex items-center justify-between rounded-xl border border-stone-200 px-3 py-2">
            <span className="flex items-center gap-2"><Avatar name={cust.name} size="sm" /> {cust.name}</span>
            <Button size="sm" variant="ghost" onClick={() => setCust(null)}>Change</Button>
          </div>
        ) : (
          <Field label="Customer">
            <Input autoFocus placeholder="Search name or mobile" value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="mt-1 divide-y divide-stone-100">
              {data?.items.map((c) => (
                <button key={c.id} type="button" onClick={() => setCust(c)} className="flex w-full items-center gap-2 py-2 text-left text-sm hover:bg-cream">
                  <Avatar name={c.name} size="sm" /> {c.name} <span className="text-stone-400">{c.phone}</span>
                </button>
              ))}
            </div>
          </Field>
        )}
        <Field label="Their answer"><Textarea value={text} onChange={(e) => setText(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

export default function CampaignDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [tab, setTab] = useState("overview");
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"complete" | "delete" | "broadcast" | "draw" | null>(null);
  const [winners, setWinners] = useState(1);
  const [drawResult, setDrawResult] = useState<{ customer_name: string; coupon: string; reward: string | null }[] | null>(null);
  const [addEntry, setAddEntry] = useState(false);

  const { data: c, isLoading, error } = useQuery({ queryKey: ["campaign", id], queryFn: () => api.get<Detail>(`/campaigns/${id}`) });
  const { data: parts } = useQuery({ queryKey: ["campaign-participants", id], queryFn: () => api.get<{ items: Participant[] }>(`/campaigns/${id}/participants`), enabled: tab === "people" });
  const hasEntries = c?.campaign_type === "LUCKY_DRAW" || c?.campaign_type === "ENGAGEMENT";
  const { data: entries } = useQuery({ queryKey: ["campaign-entries", id], queryFn: () => api.get<Entries>(`/campaigns/${id}/entries`), enabled: !!hasEntries });

  if (isLoading) return <PageLoader />;
  if (error || !c) return <ErrorState error={error} />;
  const meta = CAMPAIGN_TYPE_META[c.campaign_type];
  const m = c.metrics;

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["campaign", id] });
    qc.invalidateQueries({ queryKey: ["campaigns"] });
    qc.invalidateQueries({ queryKey: ["campaign-entries", id] });
  };
  const act = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    try {
      await fn();
      toast.success(ok);
      refresh();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const canEdit = c.status !== "ACTIVE" && c.status !== "COMPLETED";
  const pendingEntries = entries?.kind === "DRAW" ? entries.items.filter((e) => e.status === "ENTERED").length : 0;

  return (
    <div className="space-y-5">
      <Link to="/admin/campaigns" className="inline-flex items-center gap-1 text-sm text-stone-500 hover:text-ink">
        <ArrowLeft className="h-4 w-4" /> Campaigns
      </Link>

      <Card className="ink-panel gold-ring overflow-hidden p-5 text-white sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-white/10 text-3xl">{meta?.icon}</span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-2xl font-bold">{c.name}</h1>
                <Badge status={c.status} />
              </div>
              <p className="text-sm text-gold-200/80">{meta?.label} · {fmtDate(c.start_at, { year: undefined })} – {fmtDate(c.end_at)} · {c.audience_type === "ALL" ? "Everyone" : c.audience_type.toLowerCase()}</p>
              <p className="mt-2 max-w-2xl text-stone-200">{c.summary}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {(c.status === "DRAFT" || c.status === "PAUSED") && (
              <Button loading={busy === "activate"} onClick={() => act("activate", () => api.post(`/campaigns/${c.id}/activate`), c.status === "PAUSED" ? "Campaign resumed" : "Campaign activated")}>
                <Play className="h-4 w-4" /> {c.status === "PAUSED" ? "Resume" : "Go live"}
              </Button>
            )}
            {(c.status === "ACTIVE" || c.status === "SCHEDULED") && (
              <Button variant="light" loading={busy === "pause"} onClick={() => act("pause", () => api.post(`/campaigns/${c.id}/pause`), "Campaign paused")}>
                <Pause className="h-4 w-4" /> Pause
              </Button>
            )}
            {canEdit && <Button variant="light" onClick={() => nav(`/admin/campaigns/${c.id}/edit`)}><Pencil className="h-4 w-4" /> Edit</Button>}
            {c.message_template && (c.status === "ACTIVE" || c.status === "SCHEDULED") && (
              <Button variant="light" onClick={() => setConfirm("broadcast")}><Send className="h-4 w-4" /> Send message</Button>
            )}
            {c.status !== "DRAFT" && c.status !== "COMPLETED" && <Button variant="light" onClick={() => setConfirm("complete")}><CheckCircle2 className="h-4 w-4" /> End now</Button>}
            {c.status === "DRAFT" && !c.activated_at && <Button variant="light" onClick={() => setConfirm("delete")}><Trash2 className="h-4 w-4" /> Delete</Button>}
          </div>
        </div>
        {c.status === "SCHEDULED" && <p className="mt-4 rounded-xl bg-white/10 px-3 py-2 text-sm text-gold-100">Goes live automatically on {fmtDateTime(c.start_at)}.</p>}
        {c.status === "DRAFT" && <p className="mt-4 rounded-xl bg-white/10 px-3 py-2 text-sm text-gold-100">This is a draft. Nothing reaches customers until you tap Go live.</p>}
      </Card>

      {m && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Customers joined" value={m.participants} sub={m.new_customers ? `${m.new_customers} new to TTH` : undefined} />
          <Stat
            label={hasEntries ? "Entries" : "Rewards given"}
            value={hasEntries ? m.entries : m.rewards_issued}
            sub={hasEntries ? (m.rewards_issued ? `${m.rewards_issued} prizes` : undefined) : `${m.rewards_redeemed} used (${m.redemption_rate}%)`}
          />
          <Stat label="Cost (discounts + rewards)" value={rupees(m.total_cost_paise)} />
          <Stat label="Sales from campaign" value={rupees(m.attributed_revenue_paise)} sub={m.roi_percent != null ? `Return ${m.roi_percent > 0 ? "+" : ""}${m.roi_percent}%` : undefined} />
        </div>
      )}

      <Tabs
        value={tab}
        onChange={setTab}
        options={[
          { value: "overview", label: "Details" },
          ...(hasEntries ? [{ value: "entries", label: c.campaign_type === "LUCKY_DRAW" ? "Draw entries" : "Story wall", count: entries?.items.length }] : []),
          { value: "people", label: "Participants", count: m?.participants },
        ]}
      />

      {tab === "overview" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader title="How it works" />
            <div className="space-y-2 px-5 pb-5 text-sm">
              <p>{c.summary}</p>
              {c.description && <p className="text-stone-500">{c.description}</p>}
              {c.rules.minimum_bill_paise > 0 && <p>Minimum bill: <b>{rupees(c.rules.minimum_bill_paise)}</b></p>}
              {c.rules.time_window?.start && <p>Hours: <b>{c.rules.time_window.start} – {c.rules.time_window.end}</b></p>}
              {c.rules.days_of_week?.length > 0 && <p>Days: <b>{c.rules.days_of_week.map((d: number) => ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][d]).join(", ")}</b></p>}
              {c.limits.per_customer && <p>Limit per customer: <b>{c.limits.per_customer}</b></p>}
              {c.limits.total && <p>Total limit: <b>{c.limits.total}</b></p>}
            </div>
          </Card>
          <Card>
            <CardHeader title="Customer message" icon={<Megaphone className="h-5 w-5" />} />
            <div className="px-5 pb-5">
              {c.message_template ? <p className="rounded-2xl rounded-tr-sm bg-[#dcf8c6] px-3 py-2 text-sm">{c.message_template}</p> : <p className="text-sm text-stone-500">No message set.</p>}
              <p className="mt-3 text-xs text-stone-500">Channels: {c.channels.join(", ") || "—"}</p>
            </div>
          </Card>
          <Card className="lg:col-span-2">
            <CardHeader title="Change history" subtitle="Each change to rules or rewards is saved as a new version" />
            <div className="px-5 pb-5 text-sm">
              {c.versions.length === 0 && <p className="text-stone-500">Version {c.version} · created {fmtDateTime(c.created_at)}. No changes since.</p>}
              {c.versions.map((v) => (
                <div key={v.version} className="flex justify-between border-t border-stone-100 py-2 first:border-0">
                  <span>Version {v.version}{v.version === c.version && <Badge className="ml-2" status="ACTIVE">current</Badge>}</span>
                  <span className="text-stone-500">{fmtDateTime(v.created_at)}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {tab === "entries" && entries?.kind === "DRAW" && (
        <Card>
          <CardHeader
            title={`${entries.items.length} entries`}
            subtitle={`${pendingEntries} still in the draw · Prize: ${c.reward_name ?? c.reward.name ?? "—"}`}
            action={<Button disabled={!pendingEntries} onClick={() => setConfirm("draw")}><Trophy className="h-4 w-4" /> Pick winner</Button>}
          />
          {entries.items.length === 0 ? (
            <EmptyState icon="🍀" title="No entries yet" text={`Each bill of ${rupees(c.rules.minimum_bill_paise)} or more gets a lucky coupon automatically.`} />
          ) : (
            <div className="divide-y divide-stone-100">
              {entries.items.map((e) => (
                <Link key={e.id} to={`/admin/customers/${e.customer_id}`} className={cn("flex items-center justify-between gap-3 px-5 py-3 hover:bg-cream/60", e.status === "WON" && "bg-gold-50")}>
                  <span className="flex items-center gap-3">
                    <span className="rounded-lg bg-ink px-2 py-1 font-mono text-xs text-gold-300">{e.code}</span>
                    <span className="text-sm font-medium">{e.name}</span>
                  </span>
                  <span className="flex items-center gap-2 text-xs text-stone-400">{relative(e.created_at)} <Badge status={e.status} /></span>
                </Link>
              ))}
            </div>
          )}
        </Card>
      )}

      {tab === "entries" && entries?.kind === "ENTRY" && (
        <Card>
          <CardHeader
            title={c.rules.prompt}
            subtitle={`${c.rules.winners_per_day || "Any number of"} winner(s) per day · Prize: ${c.reward_name ?? "recognition"}`}
            action={c.status === "ACTIVE" && <Button variant="outline" onClick={() => setAddEntry(true)}><Plus className="h-4 w-4" /> Add entry</Button>}
          />
          {entries.items.length === 0 ? (
            <EmptyState icon="🌟" title="No entries yet" text="Customers can answer from their app, or you can add answers at the counter." />
          ) : (
            <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
              {entries.items.map((e) => (
                <div key={e.id} className={cn("flex flex-col rounded-2xl border p-4", e.winner ? "border-gold-400 bg-gold-50" : "border-stone-200 bg-white")}>
                  <p className="flex-1 text-[15px] italic">“{e.text}”</p>
                  <div className="mt-3 flex items-center justify-between gap-2">
                    <span className="text-xs text-stone-500">— {e.name} · {relative(e.created_at)}</span>
                    {e.winner ? (
                      <Badge status="WON">🏆 winner</Badge>
                    ) : (
                      <Button size="sm" variant="outline" loading={busy === e.id} onClick={() => act(e.id, () => api.post(`/campaigns/${c.id}/entries/${e.id}/winner`), `${e.name} is today's winner!`)}>
                        <Trophy className="h-3.5 w-3.5" /> Winner
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {tab === "people" && (
        <Card className="divide-y divide-stone-100">
          {!parts ? (
            <PageLoader />
          ) : parts.items.length === 0 ? (
            <EmptyState icon="👥" title="No participants yet" />
          ) : (
            parts.items.map((p) => (
              <Link key={p.customer_id} to={`/admin/customers/${p.customer_id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-cream/60">
                <span className="flex items-center gap-3"><Avatar name={p.name} size="sm" /><span><span className="block text-sm font-medium">{p.name}</span><span className="text-xs text-stone-400">{p.customer_code}</span></span></span>
                <span className="text-right text-xs text-stone-500">
                  {c.campaign_type === "VISIT_BASED" && <b className="block text-sm text-ink">{p.visits} visits</b>}
                  joined {relative(p.joined_at)}
                </span>
              </Link>
            ))
          )}
        </Card>
      )}

      {/* Confirmations */}
      <Modal
        open={confirm === "complete" || confirm === "delete" || confirm === "broadcast"}
        onClose={() => setConfirm(null)}
        size="sm"
        title={confirm === "complete" ? "End this campaign now?" : confirm === "delete" ? "Delete this draft?" : "Send campaign message?"}
        footer={
          <>
            <Button variant="outline" className="flex-1" onClick={() => setConfirm(null)}>Back</Button>
            <Button
              className="flex-1"
              variant={confirm === "broadcast" ? "primary" : "danger"}
              loading={!!busy}
              onClick={async () => {
                const k = confirm;
                if (k === "complete") await act("complete", () => api.post(`/campaigns/${c.id}/complete`), "Campaign ended");
                if (k === "delete") {
                  await act("delete", () => api.del(`/campaigns/${c.id}`), "Draft deleted");
                  nav("/admin/campaigns", { replace: true });
                }
                if (k === "broadcast") {
                  setBusy("broadcast");
                  try {
                    const r = await api.post<{ queued: number }>(`/campaigns/${c.id}/broadcast`);
                    toast.success(r.queued ? `${r.queued} WhatsApp messages ready to send in Messages` : "Everyone in this audience already got today's message");
                    qc.invalidateQueries({ queryKey: ["notifications-badge"] });
                  } catch (e) {
                    toast.error(errorText(e));
                  } finally {
                    setBusy(null);
                  }
                }
                setConfirm(null);
              }}
            >
              {confirm === "complete" ? "End campaign" : confirm === "delete" ? "Delete" : "Prepare messages"}
            </Button>
          </>
        }
      >
        <p className="text-sm text-stone-600">
          {confirm === "complete" && "Customers will stop earning from it immediately. Rewards already given stay valid. Reports are kept."}
          {confirm === "delete" && "This draft will be removed permanently."}
          {confirm === "broadcast" && "We'll prepare a WhatsApp message for every customer in the audience who agreed to receive messages. You send them one tap at a time from the Messages screen."}
        </p>
      </Modal>

      <Modal
        open={confirm === "draw"}
        onClose={() => { setConfirm(null); setDrawResult(null); }}
        size="sm"
        title={drawResult ? "🎉 We have a winner!" : "Run the lucky draw"}
        footer={
          drawResult ? (
            <Button className="w-full" onClick={() => { setConfirm(null); setDrawResult(null); }}>Done</Button>
          ) : (
            <Button className="w-full" size="lg" loading={busy === "draw"} onClick={async () => {
              setBusy("draw");
              try {
                const r = await api.post<{ winners: { customer_name: string; coupon: string; reward: string | null }[] }>(`/campaigns/${c.id}/draw`, { winners });
                setDrawResult(r.winners);
                refresh();
              } catch (e) {
                toast.error(errorText(e));
              } finally {
                setBusy(null);
              }
            }}><Trophy className="h-5 w-5" /> Draw now</Button>
          )
        }
      >
        {drawResult ? (
          <div className="space-y-3">
            {drawResult.map((w) => (
              <div key={w.coupon} className="animate-pop rounded-2xl ink-panel gold-ring p-5 text-center text-white">
                <div className="font-mono text-sm text-gold-300">{w.coupon}</div>
                <div className="mt-1 text-2xl font-bold gold-text">{w.customer_name}</div>
                <div className="mt-1 text-sm text-stone-300">wins {w.reward ?? "the prize"}</div>
              </div>
            ))}
            <p className="text-center text-xs text-stone-500">The prize is in their wallet and a WhatsApp message is ready to send.</p>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-sm text-stone-600">A winner is picked fairly at random from {pendingEntries} entries. Each customer can win only once.</p>
            <Field label="Number of winners"><Input type="number" min={1} max={20} value={winners} onChange={(e) => setWinners(Math.max(1, Math.min(20, Number(e.target.value) || 1)))} /></Field>
          </div>
        )}
      </Modal>

      {addEntry && <AddEntryModal campaign={c} onClose={() => setAddEntry(false)} />}
    </div>
  );
}
