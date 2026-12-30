import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Check, Plus, Trash2 } from "lucide-react";
import { api } from "../../lib/api";
import { fmtDateTime, rupees, toLocalInput } from "../../lib/format";
import { errorText, toast } from "../../lib/toast";
import type { Campaign, Product } from "../../lib/types";
import { CAMPAIGN_TYPE_META } from "../../lib/types";
import { Button, Card, ErrorState, Field, Input, PageLoader, Select, Textarea, Toggle, cn } from "../../components/ui";
import { RewardEditor, describeReward, type RewardConfig } from "../../components/RewardEditor";

interface Template {
  key: string; title: string; icon: string; blurb: string; campaign_type: string; name: string; description: string;
  dates: [string, string]; audience_type: string; rules: Record<string, any>; reward: Record<string, any>; limits: Record<string, any>;
  message_template: string;
}

interface Draft {
  name: string; description: string; campaign_type: string; template_key: string | null;
  start_at: string; end_at: string; audience_type: string;
  rules: Record<string, any>; reward: Record<string, any>; limits: Record<string, any>;
  message_template: string; channels: string[];
}

const STEPS = ["Type", "Details", "Audience", "Rules", "Reward", "Message", "Review"];
const AUDIENCES = [
  { id: "ALL", label: "Everyone", icon: "👥", help: "All customers, including walk-ins for discounts" },
  { id: "NEW", label: "New customers", icon: "🌱", help: "Customers who join during the campaign" },
  { id: "EXISTING", label: "Existing customers", icon: "🤝", help: "Customers who joined before it started" },
  { id: "INACTIVE", label: "Inactive customers", icon: "💤", help: "Haven't visited for a number of days" },
  { id: "VIP", label: "VIP customers", icon: "👑", help: "High spenders (threshold in Settings)" },
];
const CHANNELS = [
  { id: "WHATSAPP", label: "WhatsApp" },
  { id: "IN_APP", label: "Customer app" },
  { id: "QR_POSTER", label: "QR poster at counter" },
  { id: "PRINTED_CARD", label: "Printed card" },
];

const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

function blank(type: string): Draft {
  const d = today();
  const end = new Date(d + "T00:00:00Z");
  end.setUTCDate(end.getUTCDate() + 7);
  const defaults: Record<string, Partial<Draft>> = {
    VISIT_BASED: { rules: { minimum_bill_paise: 1200, max_visits_per_day: 1, milestones: [{ visit: 5, reward: { type: "FREE_PRODUCT" } }] } },
    DISCOUNT: { rules: { target: "PRODUCT", product_ids: [], discount_type: "FLAT", value: 200 } },
    COMBO: { rules: { product_ids: [], combo_price_paise: 0 } },
    REFERRAL: { rules: { minimum_bill_paise: 1200 }, reward: { referrer: {}, referred: {} }, limits: { per_customer: 10 } },
    BIRTHDAY: { rules: { window_days: 0 } },
    LUCKY_DRAW: { rules: { minimum_bill_paise: 3000, max_entries_per_day: 1 }, reward: { name: "" } },
    WIN_BACK: { rules: { inactive_days: 15 }, limits: { per_customer: 1 } },
    ENGAGEMENT: { rules: { prompt: "", winners_per_day: 1 }, limits: { per_customer: 3 } },
  };
  return {
    name: "", description: "", campaign_type: type, template_key: null,
    start_at: `${d}T00:00`, end_at: `${end.toISOString().slice(0, 10)}T23:59`, audience_type: "ALL",
    rules: {}, reward: {}, limits: {}, message_template: "", channels: ["WHATSAPP", "IN_APP"],
    ...defaults[type],
  };
}

function fromTemplate(t: Template): Draft {
  return {
    name: t.name, description: t.description, campaign_type: t.campaign_type, template_key: t.key,
    start_at: t.dates[0].slice(0, 16), end_at: t.dates[1].slice(0, 16), audience_type: t.audience_type,
    rules: structuredClone(t.rules), reward: structuredClone(t.reward), limits: structuredClone(t.limits),
    message_template: t.message_template, channels: ["WHATSAPP", "IN_APP"],
  };
}

function fromCampaign(c: Campaign): Draft {
  return {
    name: c.name, description: c.description ?? "", campaign_type: c.campaign_type, template_key: c.template_key,
    start_at: toLocalInput(c.start_at), end_at: toLocalInput(c.end_at), audience_type: c.audience_type,
    rules: structuredClone(c.rules), reward: structuredClone(c.reward), limits: structuredClone(c.limits),
    message_template: c.message_template ?? "", channels: c.channels?.length ? c.channels : ["WHATSAPP", "IN_APP"],
  };
}

const money = (paise: number | undefined) => (paise ? String(paise / 100) : "");
const toPaise = (s: string) => Math.round(Number(s.replace(/[^\d.]/g, "") || 0) * 100);
const int = (s: string) => Number(s.replace(/\D/g, "") || 0);

function ProductChips({ products, selected, onChange }: { products: Product[]; selected: string[]; onChange: (ids: string[]) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {products.map((p) => {
        const on = selected.includes(p.id);
        return (
          <button
            key={p.id}
            type="button"
            onClick={() => onChange(on ? selected.filter((x) => x !== p.id) : [...selected, p.id])}
            className={cn("flex items-center gap-1.5 rounded-full border px-3 py-2 text-sm font-medium transition", on ? "border-gold-500 bg-gold-50 ring-2 ring-gold-200" : "border-stone-200 bg-white")}
          >
            <span>{p.emoji}</span> {p.name} <span className="text-stone-400">{rupees(p.selling_price_paise)}</span>
            {on && <Check className="h-4 w-4 text-gold-700" />}
          </button>
        );
      })}
    </div>
  );
}

export default function CampaignWizard() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const editing = !!id;
  const [step, setStep] = useState(editing ? 1 : 0);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState<"draft" | "activate" | null>(null);

  const { data: tpl } = useQuery({ queryKey: ["campaign-templates"], queryFn: () => api.get<{ items: Template[] }>("/campaign-templates") });
  const { data: prods } = useQuery({ queryKey: ["products"], queryFn: () => api.get<{ items: Product[] }>("/products") });
  const { data: existing, isLoading: loadingExisting, error } = useQuery({
    queryKey: ["campaign", id],
    queryFn: () => api.get<Campaign>(`/campaigns/${id}`),
    enabled: editing,
  });
  const products = prods?.items ?? [];

  useEffect(() => {
    if (editing && existing && !draft) setDraft(fromCampaign(existing));
  }, [editing, existing, draft]);
  useEffect(() => {
    const key = params.get("template");
    if (!editing && key && tpl && !draft) {
      const t = tpl.items.find((x) => x.key === key);
      if (t) {
        setDraft(fromTemplate(t));
        setStep(1);
      }
    }
  }, [params, tpl, editing, draft]);

  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const setRules = (patch: Record<string, any>) => setDraft((d) => (d ? { ...d, rules: { ...d.rules, ...patch } } : d));
  const setReward = (reward: Record<string, any>) => setDraft((d) => (d ? { ...d, reward } : d));
  const setLimits = (patch: Record<string, any>) => setDraft((d) => (d ? { ...d, limits: { ...d.limits, ...patch } } : d));

  const problem = useMemo(() => {
    if (!draft) return "Choose a type";
    const r = draft.rules;
    const t = draft.campaign_type;
    if (step >= 1) {
      if (draft.name.trim().length < 3) return "Give the campaign a name";
      if (!draft.start_at || !draft.end_at || draft.end_at <= draft.start_at) return "End must be after start";
    }
    if (step >= 3) {
      if (t === "VISIT_BASED") {
        const ms = (r.milestones ?? []) as { visit: number }[];
        if (!ms.length) return "Add at least one milestone";
        if (new Set(ms.map((m) => m.visit)).size !== ms.length || ms.some((m) => !m.visit)) return "Each milestone needs a different visit number";
      }
      if (t === "DISCOUNT") {
        if (!r.value) return "Set the discount amount";
        if (r.discount_type === "PERCENT" && r.value > 100) return "Percentage cannot exceed 100";
        if (r.target === "PRODUCT" && !r.product_ids?.length) return "Pick the products";
      }
      if (t === "COMBO") {
        if ((r.product_ids?.length ?? 0) < 2) return "Pick at least two products";
        if (!r.combo_price_paise) return "Set the combo price";
      }
      if (t === "ENGAGEMENT" && !r.prompt?.trim()) return "Write the question for customers";
    }
    if (step >= 4) {
      const ok = (x?: RewardConfig) => !!x?.type && (x.type !== "FREE_PRODUCT" || !!x.product_id) && (x.type !== "MAX_VALUE_ITEM" || !!x.max_value_paise) && (x.type !== "FLAT_DISCOUNT" || !!x.value_paise);
      if (t === "VISIT_BASED" && (r.milestones ?? []).some((m: any) => !ok(m.reward))) return "Complete each milestone's reward";
      if (t === "REFERRAL" && (!ok(draft.reward.referrer) || !ok(draft.reward.referred))) return "Choose both rewards";
      if ((t === "BIRTHDAY" || t === "WIN_BACK") && !ok(draft.reward)) return "Choose the reward";
      if (t === "LUCKY_DRAW" && !draft.reward.name?.trim() && !draft.reward.type) return "Describe the prize";
    }
    return null;
  }, [draft, step]);

  if (editing && loadingExisting) return <PageLoader />;
  if (editing && error) return <ErrorState error={error} />;
  if (editing && existing && (existing.status === "ACTIVE" || existing.status === "COMPLETED")) {
    return (
      <Card className="mx-auto max-w-md p-6 text-center">
        <p className="font-semibold">{existing.status === "ACTIVE" ? "Pause this campaign before editing it." : "Completed campaigns cannot be edited."}</p>
        <Button className="mt-4" variant="outline" onClick={() => nav(`/admin/campaigns/${id}`)}>Back to campaign</Button>
      </Card>
    );
  }

  const meta = draft ? CAMPAIGN_TYPE_META[draft.campaign_type] : null;
  const skipReward = draft && ["DISCOUNT", "COMBO"].includes(draft.campaign_type);

  const next = () => {
    let s = step + 1;
    if (s === 4 && skipReward) s = 5;
    setStep(Math.min(s, STEPS.length - 1));
    window.scrollTo({ top: 0 });
  };
  const prev = () => {
    let s = step - 1;
    if (s === 4 && skipReward) s = 3;
    if (s === 0 && editing) return nav(-1);
    setStep(Math.max(s, 0));
    window.scrollTo({ top: 0 });
  };

  const save = async (activate: boolean) => {
    if (!draft) return;
    setSaving(activate ? "activate" : "draft");
    try {
      const body = { ...draft, description: draft.description || null, message_template: draft.message_template || null };
      const c = editing
        ? await api.patch<Campaign>(`/campaigns/${id}`, (({ campaign_type: _t, template_key: _k, ...rest }) => rest)(body))
        : await api.post<Campaign>("/campaigns", body);
      let final = c;
      if (activate) final = await api.post<Campaign>(`/campaigns/${c.id}/activate`);
      qc.invalidateQueries({ queryKey: ["campaigns"] });
      qc.invalidateQueries({ queryKey: ["campaign", c.id] });
      toast.success(activate ? (final.status === "SCHEDULED" ? `Scheduled. Goes live ${fmtDateTime(final.start_at)}` : "Campaign is live!") : "Saved as draft");
      nav(`/admin/campaigns/${c.id}`, { replace: true });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="mx-auto max-w-3xl pb-28">
      <button onClick={prev} className="mb-3 inline-flex items-center gap-1 text-sm text-stone-500 hover:text-ink">
        <ArrowLeft className="h-4 w-4" /> {step === 0 || (editing && step === 1) ? "Cancel" : "Back"}
      </button>
      <h1 className="text-2xl font-bold">{editing ? "Edit campaign" : "New campaign"}</h1>

      {/* Stepper */}
      <div className="no-scrollbar my-5 flex gap-1 overflow-x-auto">
        {STEPS.map((s, i) => {
          const hidden = (i === 0 && editing) || (i === 4 && skipReward);
          if (hidden) return null;
          return (
            <div key={s} className="flex min-w-[70px] flex-1 flex-col gap-1.5">
              <div className={cn("h-1.5 rounded-full", i <= step ? "gold-bg" : "bg-stone-200")} />
              <span className={cn("text-[11px] font-medium", i === step ? "text-ink" : "text-stone-400")}>{s}</span>
            </div>
          );
        })}
      </div>

      {/* Step 0: template / type */}
      {step === 0 && (
        <div className="space-y-6">
          <div>
            <h2 className="mb-1 text-lg font-semibold">Start from a ready-made idea</h2>
            <p className="mb-3 text-sm text-stone-500">Everything is pre-filled. You can change any detail in the next steps.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {(tpl?.items ?? []).map((t) => (
                <Card key={t.key} onClick={() => { setDraft(fromTemplate(t)); setStep(1); }} className="flex items-start gap-3 p-4">
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-cream text-2xl">{t.icon}</span>
                  <div>
                    <div className="font-semibold">{t.title}</div>
                    <div className="text-sm text-stone-500">{t.blurb}</div>
                  </div>
                </Card>
              ))}
            </div>
          </div>
          <div>
            <h2 className="mb-3 text-lg font-semibold">Or start from scratch</h2>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {Object.entries(CAMPAIGN_TYPE_META).map(([k, m]) => (
                <button key={k} onClick={() => { setDraft(blank(k)); setStep(1); }} className="rounded-2xl border border-stone-200 bg-white p-3 text-left transition hover:border-gold-300">
                  <div className="text-2xl">{m.icon}</div>
                  <div className="mt-1 text-sm font-semibold">{m.label}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {draft && step > 0 && meta && (
        <div className="mb-4 flex items-center gap-2 rounded-xl bg-cream px-3 py-2 text-sm">
          <span className="text-xl">{meta.icon}</span>
          <span><b>{meta.label}</b> · {meta.help}</span>
        </div>
      )}

      {/* Step 1: details */}
      {draft && step === 1 && (
        <Card className="space-y-4 p-5">
          <Field label="Campaign name"><Input value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Anniversary Loyalty Week" /></Field>
          <Field label="Description" hint="Customers see this in their app"><Textarea value={draft.description} onChange={(e) => set({ description: e.target.value })} /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Starts"><Input type="datetime-local" value={draft.start_at} onChange={(e) => set({ start_at: e.target.value })} /></Field>
            <Field label="Ends"><Input type="datetime-local" value={draft.end_at} onChange={(e) => set({ end_at: e.target.value })} /></Field>
          </div>
        </Card>
      )}

      {/* Step 2: audience */}
      {draft && step === 2 && (
        <div className="space-y-3">
          {AUDIENCES.map((a) => (
            <button
              key={a.id}
              onClick={() => set({ audience_type: a.id })}
              className={cn("flex w-full items-center gap-3 rounded-2xl border bg-white p-4 text-left transition", draft.audience_type === a.id ? "border-gold-500 ring-2 ring-gold-200" : "border-stone-200")}
            >
              <span className="text-2xl">{a.icon}</span>
              <span className="flex-1">
                <span className="block font-semibold">{a.label}</span>
                <span className="block text-sm text-stone-500">{a.help}</span>
              </span>
              {draft.audience_type === a.id && <Check className="h-5 w-5 text-gold-700" />}
            </button>
          ))}
          {draft.audience_type === "INACTIVE" && draft.campaign_type !== "WIN_BACK" && (
            <Card className="p-4">
              <Field label="Inactive for at least (days)"><Input inputMode="numeric" value={draft.rules.inactive_days ?? 15} onChange={(e) => setRules({ inactive_days: int(e.target.value) })} /></Field>
            </Card>
          )}
        </div>
      )}

      {/* Step 3: rules */}
      {draft && step === 3 && (
        <Card className="space-y-5 p-5">
          {draft.campaign_type === "VISIT_BASED" && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Minimum bill to count a visit (₹)"><Input inputMode="numeric" value={money(draft.rules.minimum_bill_paise)} onChange={(e) => setRules({ minimum_bill_paise: toPaise(e.target.value) })} /></Field>
                <Field label="Max visits counted per day"><Input inputMode="numeric" value={draft.rules.max_visits_per_day ?? ""} onChange={(e) => setRules({ max_visits_per_day: int(e.target.value) || null })} /></Field>
              </div>
              <div>
                <div className="mb-2 text-sm font-medium text-stone-700">Milestones (visits during the campaign)</div>
                <p className="mb-3 text-xs text-stone-500">You'll choose each milestone's reward in the next step.</p>
                <div className="space-y-2">
                  {(draft.rules.milestones ?? []).map((m: any, i: number) => (
                    <div key={i} className="flex items-center gap-2">
                      <span className="w-16 text-sm text-stone-500">Visit #</span>
                      <Input className="w-24" inputMode="numeric" value={m.visit || ""} onChange={(e) => {
                        const ms = [...draft.rules.milestones];
                        ms[i] = { ...m, visit: int(e.target.value) };
                        setRules({ milestones: ms });
                      }} />
                      <Button variant="ghost" size="sm" aria-label="Remove" onClick={() => setRules({ milestones: draft.rules.milestones.filter((_: any, j: number) => j !== i) })}><Trash2 className="h-4 w-4" /></Button>
                    </div>
                  ))}
                </div>
                <Button className="mt-2" variant="outline" size="sm" onClick={() => {
                  const ms = draft.rules.milestones ?? [];
                  const last = ms.length ? Math.max(...ms.map((m: any) => m.visit || 0)) : 0;
                  setRules({ milestones: [...ms, { visit: last + 5, reward: { type: "FREE_PRODUCT", product_id: products[0]?.id } }] });
                }}><Plus className="h-4 w-4" /> Add milestone</Button>
              </div>
            </>
          )}

          {draft.campaign_type === "DISCOUNT" && (
            <>
              <Field label="Applies to">
                <div className="grid grid-cols-2 gap-2">
                  {[{ id: "PRODUCT", l: "Specific items" }, { id: "BILL", l: "Whole bill" }].map((o) => (
                    <button key={o.id} type="button" onClick={() => setRules({ target: o.id })} className={cn("h-12 rounded-xl border font-medium", draft.rules.target === o.id ? "border-gold-500 bg-gold-50 ring-2 ring-gold-200" : "border-stone-200")}>{o.l}</button>
                  ))}
                </div>
              </Field>
              {draft.rules.target === "PRODUCT" && <ProductChips products={products} selected={draft.rules.product_ids ?? []} onChange={(ids) => setRules({ product_ids: ids })} />}
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Type">
                  <Select value={draft.rules.discount_type} onChange={(e) => setRules({ discount_type: e.target.value, value: e.target.value === "PERCENT" ? 10 : 200 })}>
                    <option value="FLAT">₹ off</option>
                    <option value="PERCENT">% off</option>
                  </Select>
                </Field>
                <Field label={draft.rules.discount_type === "PERCENT" ? "Percent" : `Amount (₹)${draft.rules.target === "PRODUCT" ? " per item" : ""}`}>
                  <Input inputMode="decimal" value={draft.rules.discount_type === "PERCENT" ? draft.rules.value ?? "" : money(draft.rules.value)} onChange={(e) => setRules({ value: draft.rules.discount_type === "PERCENT" ? int(e.target.value) : toPaise(e.target.value) })} />
                </Field>
                <Field label="Max discount per bill (₹)" hint="Optional"><Input inputMode="numeric" value={money(draft.rules.max_discount_paise)} onChange={(e) => setRules({ max_discount_paise: toPaise(e.target.value) || null })} /></Field>
              </div>
              <Field label="Minimum bill (₹)" hint="Optional"><Input inputMode="numeric" value={money(draft.rules.minimum_bill_paise)} onChange={(e) => setRules({ minimum_bill_paise: toPaise(e.target.value) || null })} /></Field>
              <TimeWindow rules={draft.rules} setRules={setRules} />
            </>
          )}

          {draft.campaign_type === "COMBO" && (
            <>
              <Field label="Items in the combo"><ProductChips products={products} selected={draft.rules.product_ids ?? []} onChange={(ids) => setRules({ product_ids: ids })} /></Field>
              {(() => {
                const regular = products.filter((p) => draft.rules.product_ids?.includes(p.id)).reduce((s, p) => s + p.selling_price_paise, 0);
                return (
                  <div className="grid items-end gap-4 sm:grid-cols-2">
                    <Field label="Combo price (₹)"><Input inputMode="numeric" value={money(draft.rules.combo_price_paise)} onChange={(e) => setRules({ combo_price_paise: toPaise(e.target.value) })} /></Field>
                    <div className="rounded-xl bg-cream px-4 py-3 text-sm">
                      Regular {rupees(regular)}
                      {draft.rules.combo_price_paise > 0 && regular > draft.rules.combo_price_paise && <b className="ml-2 text-leaf">Saves {rupees(regular - draft.rules.combo_price_paise)}</b>}
                    </div>
                  </div>
                );
              })()}
              <TimeWindow rules={draft.rules} setRules={setRules} />
            </>
          )}

          {draft.campaign_type === "REFERRAL" && (
            <Field label="Friend's first bill must be at least (₹)" hint="Rewards are given only after the friend's first qualifying purchase">
              <Input inputMode="numeric" value={money(draft.rules.minimum_bill_paise)} onChange={(e) => setRules({ minimum_bill_paise: toPaise(e.target.value) })} />
            </Field>
          )}

          {draft.campaign_type === "BIRTHDAY" && (
            <Field label="Birthday window (days after birthday)" hint="0 = the treat is added only on the birthday itself (when they visit or open the app)">
              <Input inputMode="numeric" value={draft.rules.window_days ?? 0} onChange={(e) => setRules({ window_days: int(e.target.value) })} />
            </Field>
          )}

          {draft.campaign_type === "LUCKY_DRAW" && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Minimum bill for an entry (₹)"><Input inputMode="numeric" value={money(draft.rules.minimum_bill_paise)} onChange={(e) => setRules({ minimum_bill_paise: toPaise(e.target.value) })} /></Field>
              <Field label="Max entries per customer per day"><Input inputMode="numeric" value={draft.rules.max_entries_per_day ?? 1} onChange={(e) => setRules({ max_entries_per_day: int(e.target.value) || 1 })} /></Field>
            </div>
          )}

          {draft.campaign_type === "WIN_BACK" && (
            <Field label="Customer hasn't visited for at least (days)">
              <Input inputMode="numeric" value={draft.rules.inactive_days ?? 15} onChange={(e) => setRules({ inactive_days: int(e.target.value) })} />
            </Field>
          )}

          {draft.campaign_type === "ENGAGEMENT" && (
            <>
              <Field label="Question or challenge" hint="Customers answer this in their app, or you can add entries at the counter">
                <Textarea value={draft.rules.prompt ?? ""} onChange={(e) => setRules({ prompt: e.target.value })} placeholder={'Complete the sentence: "Chai ke bina meri subah..."'} />
              </Field>
              <Field label="Winners per day"><Input inputMode="numeric" value={draft.rules.winners_per_day ?? 1} onChange={(e) => setRules({ winners_per_day: int(e.target.value) })} /></Field>
            </>
          )}

          <div className="grid gap-4 border-t border-stone-100 pt-4 sm:grid-cols-2">
            <Field label={draft.campaign_type === "ENGAGEMENT" ? "Entries per customer" : "Max benefits per customer"} hint="Empty = no limit">
              <Input inputMode="numeric" value={draft.limits.per_customer ?? ""} onChange={(e) => setLimits({ per_customer: int(e.target.value) || null })} />
            </Field>
            <Field label="Max benefits in total" hint="Empty = no limit"><Input inputMode="numeric" value={draft.limits.total ?? ""} onChange={(e) => setLimits({ total: int(e.target.value) || null })} /></Field>
          </div>
        </Card>
      )}

      {/* Step 4: reward */}
      {draft && step === 4 && (
        <div className="space-y-4">
          {draft.campaign_type === "VISIT_BASED" &&
            (draft.rules.milestones ?? []).map((m: any, i: number) => (
              <Card key={i} className="p-5">
                <div className="mb-3 font-semibold">🎟️ At visit {m.visit}</div>
                <RewardEditor products={products} value={m.reward ?? {}} onChange={(rw) => {
                  const ms = [...draft.rules.milestones];
                  ms[i] = { ...m, reward: rw };
                  setRules({ milestones: ms });
                }} />
              </Card>
            ))}
          {draft.campaign_type === "REFERRAL" && (
            <>
              <Card className="p-5"><div className="mb-3 font-semibold">🙋 The customer who refers</div><RewardEditor products={products} value={draft.reward.referrer ?? {}} onChange={(rw) => setReward({ ...draft.reward, referrer: rw })} /></Card>
              <Card className="p-5"><div className="mb-3 font-semibold">🆕 The new friend</div><RewardEditor products={products} value={draft.reward.referred ?? {}} onChange={(rw) => setReward({ ...draft.reward, referred: rw })} /></Card>
            </>
          )}
          {["BIRTHDAY", "WIN_BACK", "ENGAGEMENT"].includes(draft.campaign_type) && (
            <Card className="p-5">
              <div className="mb-3 font-semibold">{draft.campaign_type === "ENGAGEMENT" ? "🌟 Winner's reward" : "🎁 Reward"}</div>
              <RewardEditor products={products} value={draft.reward} onChange={setReward} />
            </Card>
          )}
          {draft.campaign_type === "LUCKY_DRAW" && (
            <Card className="space-y-4 p-5">
              <Field label="Prize name" hint="Shown to customers, e.g. Chai hamper"><Input value={draft.reward.name ?? ""} onChange={(e) => setReward({ ...draft.reward, name: e.target.value })} /></Field>
              <div>
                <div className="mb-2 text-sm text-stone-600">Optionally add a reward to the winner's wallet:</div>
                <RewardEditor products={products} value={draft.reward} onChange={(rw) => setReward({ ...rw, name: draft.reward.name })} showName={false} />
              </div>
            </Card>
          )}
        </div>
      )}

      {/* Step 5: message */}
      {draft && step === 5 && (
        <div className="grid gap-4 md:grid-cols-2">
          <Card className="space-y-4 p-5">
            <Field label="Message to customers" hint="Use {name} for the customer's first name, {referral_code} for their bring-a-friend code (their mobile number) and {code} for their card number">
              <Textarea className="min-h-[140px]" value={draft.message_template} onChange={(e) => set({ message_template: e.target.value })} />
            </Field>
            <div>
              <div className="mb-2 text-sm font-medium text-stone-700">Where to promote</div>
              <div className="flex flex-wrap gap-2">
                {CHANNELS.map((c) => {
                  const on = draft.channels.includes(c.id);
                  return (
                    <button key={c.id} type="button" onClick={() => set({ channels: on ? draft.channels.filter((x) => x !== c.id) : [...draft.channels, c.id] })}
                      className={cn("rounded-full border px-3 py-2 text-sm font-medium", on ? "border-gold-500 bg-gold-50" : "border-stone-200")}>
                      {on && "✓ "}{c.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <p className="text-xs text-stone-500">WhatsApp messages go only to customers who agreed to receive them. You can send them from the campaign page after it's live.</p>
          </Card>
          <div className="rounded-3xl bg-[#e5ddd5] p-4">
            <div className="mb-2 text-center text-[11px] text-stone-500">Preview</div>
            <div className="ml-auto max-w-[85%] rounded-2xl rounded-tr-sm bg-[#dcf8c6] px-3 py-2 text-sm shadow-sm">
              {(draft.message_template || "Your message will appear here").replaceAll("{name}", "Rahul").replaceAll("{referral_code}", "9876543210").replaceAll("{code}", "TTH-0001").replaceAll("{reward}", "a free tea").replaceAll("{shop}", "The Tea House")}
              <div className="mt-1 text-right text-[10px] text-stone-500">10:30 am ✓✓</div>
            </div>
          </div>
        </div>
      )}

      {/* Step 6: review */}
      {draft && step === 6 && (
        <Card className="divide-y divide-stone-100">
          <Row label="Name" value={draft.name} onEdit={() => setStep(1)} />
          <Row label="When" value={`${fmtDateTime(draft.start_at + ":00+05:30")} → ${fmtDateTime(draft.end_at + ":00+05:30")}`} onEdit={() => setStep(1)} />
          <Row label="Audience" value={AUDIENCES.find((a) => a.id === draft.audience_type)?.label} onEdit={() => setStep(2)} />
          <Row label="How it works" value={<Summary draft={draft} products={products} />} onEdit={() => setStep(3)} />
          {(draft.limits.per_customer || draft.limits.total) && (
            <Row label="Limits" value={[draft.limits.per_customer && `${draft.limits.per_customer} per customer`, draft.limits.total && `${draft.limits.total} in total`].filter(Boolean).join(" · ")} onEdit={() => setStep(3)} />
          )}
          <Row label="Message" value={draft.message_template || "—"} onEdit={() => setStep(5)} />
        </Card>
      )}

      {/* Footer actions */}
      {draft && step > 0 && (
        <div className="fixed inset-x-0 bottom-16 z-30 border-t border-stone-200 bg-white/95 px-4 py-3 backdrop-blur lg:bottom-0 lg:left-64 safe-bottom">
          <div className="mx-auto flex max-w-3xl items-center justify-between gap-3">
            <span className="min-w-0 truncate text-sm text-red-600">{problem}</span>
            {step < 6 ? (
              <Button size="lg" disabled={!!problem} onClick={next}>Next <ArrowRight className="h-4 w-4" /></Button>
            ) : (
              <div className="flex gap-2">
                <Button size="lg" variant="outline" loading={saving === "draft"} disabled={!!saving || !!problem} onClick={() => save(false)}>Save draft</Button>
                <Button size="lg" loading={saving === "activate"} disabled={!!saving || !!problem} onClick={() => save(true)}>Save & go live</Button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function TimeWindow({ rules, setRules }: { rules: Record<string, any>; setRules: (p: Record<string, any>) => void }) {
  const on = !!rules.time_window?.start;
  const days: number[] = rules.days_of_week ?? [];
  const names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  return (
    <div className="space-y-3 rounded-xl border border-stone-200 p-4">
      <Toggle checked={on} onChange={(v) => setRules({ time_window: v ? { start: "16:00", end: "18:00" } : null })} label="Only at certain hours (Happy hours)" />
      {on && (
        <div className="grid grid-cols-2 gap-3">
          <Field label="From"><Input type="time" value={rules.time_window.start} onChange={(e) => setRules({ time_window: { ...rules.time_window, start: e.target.value } })} /></Field>
          <Field label="To"><Input type="time" value={rules.time_window.end} onChange={(e) => setRules({ time_window: { ...rules.time_window, end: e.target.value } })} /></Field>
        </div>
      )}
      <div>
        <div className="mb-1.5 text-sm text-stone-600">Days {days.length ? "" : "(every day)"}</div>
        <div className="flex flex-wrap gap-1.5">
          {names.map((n, i) => (
            <button key={n} type="button" onClick={() => setRules({ days_of_week: days.includes(i) ? days.filter((d) => d !== i) : [...days, i].sort() })}
              className={cn("h-9 w-12 rounded-lg border text-sm", days.includes(i) ? "border-gold-500 bg-gold-50 font-semibold" : "border-stone-200")}>
              {n}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function Row({ label, value, onEdit }: { label: string; value: ReactNode; onEdit: () => void }) {
  return (
    <div className="flex items-start gap-3 px-5 py-4">
      <div className="w-28 shrink-0 text-sm text-stone-500">{label}</div>
      <div className="min-w-0 flex-1 text-sm font-medium">{value}</div>
      <button onClick={onEdit} className="text-sm font-semibold text-gold-700">Edit</button>
    </div>
  );
}

function Summary({ draft, products }: { draft: Draft; products: Product[] }) {
  const r = draft.rules;
  const names = (ids: string[] = []) => products.filter((p) => ids.includes(p.id)).map((p) => p.name).join(" + ");
  const window = r.time_window?.start ? ` between ${r.time_window.start}–${r.time_window.end}` : "";
  switch (draft.campaign_type) {
    case "VISIT_BASED":
      return (
        <ul className="space-y-1">
          {(r.milestones ?? []).map((m: any) => <li key={m.visit}>🎟️ {m.visit} visits → {describeReward(m.reward, products)}</li>)}
          <li className="text-xs font-normal text-stone-500">Bills of {rupees(r.minimum_bill_paise)}+ count · max {r.max_visits_per_day || "∞"} per day</li>
        </ul>
      );
    case "DISCOUNT":
      return <>{r.discount_type === "PERCENT" ? `${r.value}% off` : `${rupees(r.value)} off`} {r.target === "PRODUCT" ? `each ${names(r.product_ids)}` : "the whole bill"}{window}</>;
    case "COMBO":
      return <>{names(r.product_ids)} for {rupees(r.combo_price_paise)}{window}</>;
    case "REFERRAL":
      return <>Referrer gets {describeReward(draft.reward.referrer, products)}, friend gets {describeReward(draft.reward.referred, products)} after a first bill of {rupees(r.minimum_bill_paise)}+</>;
    case "BIRTHDAY":
      return <>{describeReward(draft.reward, products)} on their birthday</>;
    case "LUCKY_DRAW":
      return <>Bills of {rupees(r.minimum_bill_paise)}+ earn an entry (max {r.max_entries_per_day}/day). Prize: {draft.reward.name || describeReward(draft.reward, products)}</>;
    case "WIN_BACK":
      return <>Returning after {r.inactive_days}+ days → {describeReward(draft.reward, products)}</>;
    case "ENGAGEMENT":
      return <>{r.prompt} · Winner gets {draft.reward.type ? describeReward(draft.reward, products) : "recognition"}</>;
  }
  return null;
}
