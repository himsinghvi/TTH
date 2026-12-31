import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Banknote, CheckCircle2, Coffee, Gift, Info, MinusCircle, Plus, QrCode, ScanLine, Search, Smartphone, X } from "lucide-react";
import { api } from "../../lib/api";
import { rupees, uid } from "../../lib/format";
import { errorText, toast } from "../../lib/toast";
import type { CustomerSummary, LoyaltyProgress, Product, Receipt, Reward } from "../../lib/types";
import { Avatar, Button, Card, Input, Spinner, cn } from "../../components/ui";
import { QrScannerModal } from "../../components/QrScanner";
import { StampCard } from "../../components/StampCard";
import { RewardCard } from "../../components/RewardCard";

interface Preview {
  total_paise: number;
  discount_paise: number;
  loyalty: LoyaltyProgress | null;
}

interface SaleResult extends Receipt {
  loyalty: { visit_added: boolean; reason: string | null; reward_earned: { id: string; name: string } | null; progress: LoyaltyProgress | null } | null;
  new_rewards: Reward[];
}

const PAY_KEY = "tth-stamp-payment";

function defaultDrink(products: Product[], c: CustomerSummary | null) {
  const pref = c?.preferred_product_id && products.find((p) => p.id === c.preferred_product_id);
  return (pref || products.find((p) => p.name.trim().toLowerCase() === "tea") || products.find((p) => /tea|chai/i.test(p.name)) || products[0])?.id ?? "";
}

export default function Stamp() {
  const qc = useQueryClient();
  const [customer, setCustomer] = useState<CustomerSummary | null>(null);
  const [productId, setProductId] = useState("");
  const [rewardId, setRewardId] = useState<string | null>(null);
  const [payment, setPayment] = useState<"CASH" | "UPI">(() => (localStorage.getItem(PAY_KEY) === "UPI" ? "UPI" : "CASH"));
  const [scanOpen, setScanOpen] = useState(true);
  const [term, setTerm] = useState("");
  const [finding, setFinding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ sale: SaleResult; customer: CustomerSummary } | null>(null);
  const keyRef = useRef(uid());
  const [scanId, setScanId] = useState(() => uid());

  const { data: prodData } = useQuery({ queryKey: ["products"], queryFn: () => api.get<{ items: Product[] }>("/products") });
  const products = useMemo(() => (prodData?.items ?? []).filter((p) => p.is_active), [prodData]);
  const product = products.find((p) => p.id === productId);
  const reward = customer?.available_rewards.find((r) => r.id === rewardId) ?? null;

  useEffect(() => {
    if (customer && !productId && products.length) setProductId(defaultDrink(products, customer));
  }, [customer, productId, products]);

  const { data: preview, isFetching: previewing, error: previewError } = useQuery({
    queryKey: ["stamp-preview", scanId, customer?.id, productId, rewardId],
    enabled: !!customer && !!productId,
    gcTime: 0,
    queryFn: () =>
      api.post<Preview>("/transactions/preview", {
        customer_id: customer!.id,
        items: [{ product_id: productId, quantity: 1 }],
        reward_ids: rewardId ? [rewardId] : [],
      }),
  });

  const pick = useCallback((c: CustomerSummary) => {
    setResult(null);
    setCustomer(c);
    setRewardId(null);
    setProductId("");
    keyRef.current = uid();
    setScanId(uid());
  }, []);

  const find = useCallback(
    async (text: string) => {
      setScanOpen(false);
      if (!text.trim()) return;
      setFinding(true);
      try {
        const r = await api.post<{ customer: CustomerSummary }>("/customers/lookup-qr", { token: text });
        pick(r.customer);
        setTerm("");
      } catch (e) {
        toast.error(errorText(e));
      } finally {
        setFinding(false);
      }
    },
    [pick],
  );

  const chooseReward = (r: Reward) => {
    if (rewardId === r.id) return setRewardId(null);
    setRewardId(r.id);
    if (r.reward_type === "FREE_PRODUCT" && r.product_id) setProductId(r.product_id);
  };

  const scanNext = () => {
    setResult(null);
    setCustomer(null);
    setScanOpen(true);
  };

  const reload = async (id: string) => {
    const fresh = await api.get<CustomerSummary>(`/customers/${id}`);
    pick(fresh);
    qc.invalidateQueries({ queryKey: ["customer", id] });
    qc.invalidateQueries({ queryKey: ["overview"] });
  };

  const [busyAction, setBusyAction] = useState<"again" | "remove" | null>(null);

  const anotherTea = async (id: string) => {
    setBusyAction("again");
    try {
      await reload(id);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusyAction(null);
    }
  };

  const removeStamp = async (c: CustomerSummary) => {
    if (!window.confirm(`Remove one stamp from ${c.name}'s Chai Card?`)) return;
    setBusyAction("remove");
    try {
      await api.post("/loyalty/adjustments", { customer_id: c.id, delta: -1, reason: "Stamp removed at the counter" });
      toast.success("Stamp removed");
      await reload(c.id);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusyAction(null);
    }
  };

  const markTaken = async () => {
    if (!customer || !productId) return;
    setSaving(true);
    try {
      const sale = await api.post<SaleResult>("/transactions", {
        customer_id: customer.id,
        items: [{ product_id: productId, quantity: 1 }],
        reward_ids: rewardId ? [rewardId] : [],
        payment_method: payment,
        idempotency_key: keyRef.current,
      });
      localStorage.setItem(PAY_KEY, payment);
      setResult({ sale, customer });
      setCustomer(null);
      qc.invalidateQueries({ queryKey: ["overview"] });
      qc.invalidateQueries({ queryKey: ["customer", customer.id] });
      if (navigator.vibrate) navigator.vibrate(80);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  const total = preview?.total_paise ?? (product?.selling_price_paise ?? 0);
  const lp = preview?.loyalty;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Scan & Stamp</h1>
          <p className="text-sm text-stone-500">Scan the customer's Chai Card, tap once, and the tea is marked on their card.</p>
        </div>
        {(customer || result) && (
          <Button variant="dark" onClick={scanNext}><ScanLine className="h-4 w-4" /> Scan next</Button>
        )}
      </div>

      {/* ------------------------------------------------ step 1: find the customer */}
      {!customer && !result && (
        <Card className="space-y-4 p-5">
          <button
            onClick={() => setScanOpen(true)}
            className="ink-panel gold-ring flex w-full flex-col items-center gap-3 rounded-3xl px-6 py-10 text-white transition hover:brightness-110"
          >
            <span className="gold-bg flex h-20 w-20 items-center justify-center rounded-full text-ink"><QrCode className="h-10 w-10" /></span>
            <span className="text-xl font-bold text-gold-100">Scan customer QR</span>
            <span className="text-sm text-stone-400">Printed Chai Card, or the QR in the customer's app</span>
          </button>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              find(term);
            }}
            className="flex gap-2"
          >
            <Input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Or type card no. (TTH-000101) or mobile" inputMode="text" />
            <Button type="submit" variant="outline" loading={finding} disabled={!term.trim()}><Search className="h-4 w-4" /> Find</Button>
          </form>
        </Card>
      )}

      {/* ------------------------------------------------ step 2: mark the tea */}
      {customer && (
        <div className="space-y-4">
          <Card className="flex items-center gap-3 p-4">
            <Avatar name={customer.name} size="lg" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-lg font-semibold">{customer.name}</div>
              <div className="font-mono text-xs tracking-wider text-stone-500">{customer.customer_code} · {customer.phone}</div>
            </div>
            <Link to={`/admin/customers/${customer.id}`} className="text-sm text-gold-700 hover:underline">Profile</Link>
            <button onClick={scanNext} className="rounded-full p-2 text-stone-400 hover:bg-stone-100" aria-label="Clear customer"><X className="h-5 w-5" /></button>
          </Card>

          {customer.loyalty && <StampCard progress={customer.loyalty} size="sm" name="Before this visit" />}
          {customer.loyalty && customer.loyalty.lifetime_visits > 0 && (
            <button
              onClick={() => removeStamp(customer)}
              disabled={busyAction !== null}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-red-600 hover:underline disabled:opacity-50"
            >
              <MinusCircle className="h-4 w-4" /> Remove a stamp (added by mistake)
            </button>
          )}

          {customer.available_rewards.length > 0 && (
            <div>
              <h2 className="mb-2 flex items-center gap-2 font-semibold"><Gift className="h-4 w-4 text-gold-600" /> Rewards ready: tap to give one now</h2>
              <div className="space-y-2">
                {customer.available_rewards.map((r) => (
                  <RewardCard key={r.id} reward={r} selected={rewardId === r.id} onClick={() => chooseReward(r)} />
                ))}
              </div>
            </div>
          )}

          <div>
            <h2 className="mb-2 flex items-center gap-2 font-semibold"><Coffee className="h-4 w-4 text-gold-600" /> What did they have?</h2>
            <div className="flex flex-wrap gap-2">
              {products.map((p) => (
                <button
                  key={p.id}
                  onClick={() => setProductId(p.id)}
                  className={cn(
                    "rounded-full border px-3.5 py-2 text-sm transition",
                    p.id === productId ? "border-gold-500 bg-gold-50 font-semibold ring-2 ring-gold-300" : "border-stone-200 bg-white hover:border-gold-300",
                  )}
                >
                  {p.emoji} {p.name} <span className="text-stone-500">{rupees(p.selling_price_paise)}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="flex gap-2">
            {(["CASH", "UPI"] as const).map((m) => (
              <button
                key={m}
                onClick={() => setPayment(m)}
                className={cn(
                  "flex flex-1 items-center justify-center gap-2 rounded-xl border py-2.5 text-sm font-medium",
                  payment === m ? "border-ink bg-ink text-gold-200" : "border-stone-200 bg-white",
                )}
              >
                {m === "CASH" ? <Banknote className="h-4 w-4" /> : <Smartphone className="h-4 w-4" />} {m === "CASH" ? "Cash" : "UPI"}
              </button>
            ))}
          </div>

          <div className={cn("flex items-start gap-2 rounded-2xl border p-3 text-sm",
            previewError ? "border-red-200 bg-red-50 text-red-800"
              : lp && lp.will_earn_stamp === false ? "border-amber-200 bg-amber-50 text-amber-900"
                : "border-emerald-200 bg-emerald-50 text-emerald-900")}
          >
            {previewing ? <Spinner className="h-4 w-4" /> : <Info className="mt-0.5 h-4 w-4 shrink-0" />}
            <span>
              {previewError ? errorText(previewError)
                : !lp ? "This sale will be saved. The Chai Card is switched off, so no stamp."
                  : lp.will_earn_stamp
                    ? lp.cycle_position >= lp.cycle_length
                      ? <>Card full: this visit starts a new card at <b>1 of {lp.cycle_length}</b>.{lp.will_unlock && <> Unlocks <b>{lp.will_unlock}</b> 🎉</>}</>
                      : <>Adds a stamp: <b>{lp.cycle_position} → {lp.cycle_position + 1}</b> of {lp.cycle_length}.{lp.will_unlock && <> Unlocks <b>{lp.will_unlock}</b> 🎉</>}</>
                    : `${lp.note ?? "No stamp for this bill"}. The sale is still saved, without a stamp.`}
            </span>
          </div>

          <Button size="xl" className="w-full" onClick={markTaken} loading={saving} disabled={!productId || !!previewError}>
            <CheckCircle2 className="h-5 w-5" />
            {reward ? `Give ${reward.name}` : `Mark ${product?.name ?? "tea"} taken`} · {rupees(total)}
          </Button>
        </div>
      )}

      {/* ------------------------------------------------ done */}
      {result && (
        <div className="space-y-4">
          <Card className="flex flex-col items-center gap-2 p-6 text-center">
            <CheckCircle2 className="h-14 w-14 text-leaf" />
            <div className="text-xl font-bold">
              {result.sale.loyalty?.visit_added ? "Stamp added" : "Sale saved"}
            </div>
            <div className="text-stone-600">
              {result.customer.name} · {result.sale.items.map((i) => i.name).join(", ")} · {rupees(result.sale.total_paise)}
            </div>
            {result.sale.loyalty && !result.sale.loyalty.visit_added && result.sale.loyalty.reason && (
              <div className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">{result.sale.loyalty.reason}</div>
            )}
            {result.sale.loyalty?.reward_earned && (
              <div className="rounded-xl bg-gold-50 px-3 py-2 font-semibold text-gold-800">🎉 Unlocked {result.sale.loyalty.reward_earned.name}</div>
            )}
            <p className="text-xs text-stone-500">The customer's app updates within a few seconds.</p>
          </Card>
          {result.sale.loyalty?.progress && <StampCard progress={result.sale.loyalty.progress} name={result.customer.name} />}
          <Button size="lg" className="w-full" onClick={() => anotherTea(result.customer.id)} loading={busyAction === "again"}>
            <Plus className="h-5 w-5" /> Another tea for {result.customer.name}
          </Button>
          {result.sale.loyalty?.visit_added && (
            <Button variant="outline" className="w-full text-red-600" onClick={() => removeStamp(result.customer)} loading={busyAction === "remove"}>
              <MinusCircle className="h-4 w-4" /> Remove this stamp
            </Button>
          )}
          <div className="grid grid-cols-2 gap-2">
            <Link to={`/admin/sales/${result.sale.id}`}><Button variant="outline" className="w-full">View bill</Button></Link>
            <Button variant="dark" onClick={scanNext}><ScanLine className="h-4 w-4" /> Scan next customer</Button>
          </div>
        </div>
      )}

      <QrScannerModal open={scanOpen} onClose={() => setScanOpen(false)} onScan={find} />
    </div>
  );
}
