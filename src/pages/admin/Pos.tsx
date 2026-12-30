import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Banknote, CheckCircle2, ChevronUp, CreditCard, Gift, Minus, MoreHorizontal, Plus, Printer, QrCode, Search, Smartphone, Sparkles,
  Trash2, UserPlus, UserRound, WifiOff, X, MessageCircle,
} from "lucide-react";
import { api } from "../../lib/api";
import { rupees, uid } from "../../lib/format";
import { useOffline } from "../../lib/offline";
import { errorText, toast } from "../../lib/toast";
import type { Category, Customer, CustomerSummary, LoyaltyProgress, Product, Receipt, Reward } from "../../lib/types";
import { Avatar, Badge, Button, Card, Modal, SegmentBadge, Spinner, cn } from "../../components/ui";
import { QrScannerModal } from "../../components/QrScanner";
import { RegisterCustomerModal } from "../../components/CustomerForm";
import { RewardCard } from "../../components/RewardCard";
import { ReceiptView, printReceipt } from "../../components/ReceiptView";

interface Bill {
  lines: { product_id: string; name: string; unit_price_paise: number; quantity: number; line_total_paise: number }[];
  subtotal_paise: number;
  discounts: { source: string; label: string; amount_paise: number; reward_id?: string }[];
  discount_paise: number;
  total_paise: number;
  loyalty: LoyaltyProgress | null;
}

interface SaleResult extends Receipt {
  duplicate: boolean;
  loyalty: { visit_added: boolean; reason: string | null; reward_earned: { id: string; name: string } | null; progress: LoyaltyProgress | null } | null;
  new_rewards: Reward[];
}

const PAYMENTS = [
  { id: "UPI", label: "UPI", icon: Smartphone },
  { id: "CASH", label: "Cash", icon: Banknote },
  { id: "CARD", label: "Card", icon: CreditCard },
  { id: "OTHER", label: "Other", icon: MoreHorizontal },
];

/* ------------------------------------------------------------------ customer picker */

function CustomerPicker({ onPick, onRegister, onScan }: { onPick: (c: CustomerSummary) => void; onRegister: (phone: string) => void; onScan: () => void }) {
  const [term, setTerm] = useState("");
  const [results, setResults] = useState<Customer[]>([]);
  const [searching, setSearching] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const digits = term.replace(/\D/g, "");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setNotFound(false);
    if (term.trim().length < 2) {
      setResults([]);
      return;
    }
    const t = setTimeout(async () => {
      setSearching(true);
      try {
        if (/^\d{10}$/.test(digits.slice(-10)) && digits.length >= 10) {
          const r = await api.post<{ found: boolean; customer: CustomerSummary | null }>("/customers/lookup-phone", { phone: digits });
          if (r.found && r.customer) {
            onPick(r.customer);
            setTerm("");
            return;
          }
          setResults([]);
          setNotFound(true);
        } else {
          const r = await api.get<{ items: Customer[] }>(`/customers?q=${encodeURIComponent(term.trim())}&limit=6`);
          setResults(r.items);
        }
      } catch (e) {
        toast.error(errorText(e));
      } finally {
        setSearching(false);
      }
    }, 280);
    return () => clearTimeout(t);
  }, [term, digits, onPick]);

  const pickById = async (id: string) => {
    try {
      const c = await api.get<CustomerSummary>(`/customers/${id}`);
      onPick(c);
      setTerm("");
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  return (
    <Card className="p-4">
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3.5 top-3.5 h-5 w-5 text-stone-400" />
          <input
            ref={inputRef}
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            inputMode="search"
            placeholder="Customer mobile number or name"
            className="h-12 w-full rounded-xl border border-stone-300 bg-white pl-11 pr-10 text-[15px] focus:border-gold-500 focus:outline-none focus:ring-4 focus:ring-gold-200/60"
          />
          {searching && <Spinner className="absolute right-3 top-3.5" />}
        </div>
        <Button variant="dark" size="lg" className="px-3.5" onClick={onScan} aria-label="Scan QR">
          <QrCode className="h-5 w-5" />
          <span className="hidden sm:inline">Scan</span>
        </Button>
      </div>

      {results.length > 0 && (
        <div className="mt-2 divide-y divide-stone-100 rounded-xl border border-stone-200">
          {results.map((c) => (
            <button key={c.id} onClick={() => pickById(c.id)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-cream">
              <Avatar name={c.name} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{c.name}</span>
                <span className="block text-xs text-stone-500">
                  {c.phone} · {c.customer_code}
                </span>
              </span>
              <span className="text-xs text-stone-400">{c.stats.transactions} visits</span>
            </button>
          ))}
        </div>
      )}

      {notFound && (
        <div className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-gold-50 px-3 py-2.5">
          <span className="text-sm text-gold-900">No customer with {digits.slice(-10)}</span>
          <Button size="sm" onClick={() => onRegister(digits.slice(-10))}>
            <UserPlus className="h-4 w-4" /> Register
          </Button>
        </div>
      )}

      {!notFound && results.length === 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <Button size="sm" variant="outline" onClick={() => onRegister(digits.length === 10 ? digits : "")}>
            <UserPlus className="h-4 w-4" /> New customer
          </Button>
          <span className="text-stone-400">or just add items for a walk-in sale</span>
        </div>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------ selected customer */

function CustomerPanel({ customer, selectedRewards, onToggleReward, onClear, online }: {
  customer: CustomerSummary; selectedRewards: string[]; onToggleReward: (r: Reward) => void; onClear: () => void; online: boolean;
}) {
  const p = customer.loyalty;
  return (
    <Card className="overflow-hidden">
      <div className="ink-panel flex items-center gap-3 px-4 py-3.5 text-white">
        <Avatar name={customer.name} tone="gold" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate font-semibold text-gold-100">{customer.name}</span>
          </div>
          <div className="text-xs text-stone-400">
            {customer.customer_code} · {customer.phone}
          </div>
        </div>
        <button onClick={onClear} className="rounded-full p-2 text-stone-400 hover:bg-white/10 hover:text-white" aria-label="Change customer">
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="space-y-3 p-4">
        <div className="flex flex-wrap gap-1.5">
          {customer.segments.map((s) => (
            <SegmentBadge key={s} segment={s} />
          ))}
          {customer.preferred_product_name && <Badge className="normal-case bg-cream text-stone-700">Likes {customer.preferred_product_name}</Badge>}
          <Badge className="normal-case">{customer.stats.transactions} visits · last {customer.stats.days_since_last_visit === 0 ? "today" : customer.stats.days_since_last_visit != null ? `${customer.stats.days_since_last_visit}d ago` : "—"}</Badge>
        </div>
        {p && (
          <div>
            <div className="mb-1.5 flex items-center justify-between text-sm">
              <span className="font-medium">
                Chai card {p.cycle_position}/{p.cycle_length}
              </span>
              {p.visits_to_next != null && (
                <span className="text-xs text-stone-500">
                  {p.visits_to_next} to {p.next_reward_name}
                </span>
              )}
            </div>
            <div className="flex gap-1">
              {Array.from({ length: p.cycle_length }, (_, i) => i + 1).map((n) => (
                <div
                  key={n}
                  className={cn(
                    "h-2.5 flex-1 rounded-full",
                    n <= p.cycle_position ? "gold-bg" : p.milestones.some((m) => m.visit === n) ? "bg-gold-200" : "bg-stone-200",
                  )}
                />
              ))}
            </div>
          </div>
        )}
        {customer.available_rewards.length > 0 && (
          <div>
            <div className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-leaf">
              <Gift className="h-4 w-4" /> {customer.available_rewards.length} reward{customer.available_rewards.length > 1 ? "s" : ""} ready. Tap to apply
            </div>
            <div className="space-y-2">
              {customer.available_rewards.map((r) => (
                <RewardCard key={r.id} reward={r} selected={selectedRewards.includes(r.id)} onClick={online ? () => onToggleReward(r) : undefined} />
              ))}
            </div>
            {!online && <p className="mt-2 text-xs text-amber-700">Rewards can be redeemed when back online.</p>}
          </div>
        )}
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ cart */

function CartPanel({
  cart, products, bill, billError, billLoading, setQty, payment, setPayment, onComplete, completing, hasCustomer, online,
}: {
  cart: Record<string, number>; products: Map<string, Product>; bill: Bill | null; billError: string | null; billLoading: boolean;
  setQty: (id: string, q: number) => void; payment: string; setPayment: (p: string) => void; onComplete: () => void; completing: boolean;
  hasCustomer: boolean; online: boolean;
}) {
  const entries = Object.entries(cart).filter(([, q]) => q > 0);
  const localSubtotal = entries.reduce((s, [id, q]) => s + (products.get(id)?.selling_price_paise ?? 0) * q, 0);
  const total = online && bill ? bill.total_paise : localSubtotal;
  return (
    <div className="flex h-full flex-col">
      <div className="flex-1 space-y-2 overflow-y-auto">
        {entries.length === 0 && (
          <div className="flex flex-col items-center py-10 text-center text-stone-400">
            <div className="text-4xl">🍵</div>
            <p className="mt-2 text-sm">Tap items to add them to the bill</p>
          </div>
        )}
        {entries.map(([id, q]) => {
          const p = products.get(id);
          if (!p) return null;
          return (
            <div key={id} className="flex items-center gap-3 rounded-xl bg-cream px-3 py-2">
              <span className="text-2xl">{p.emoji ?? "🍵"}</span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{p.name}</div>
                <div className="text-xs text-stone-500">{rupees(p.selling_price_paise)} each</div>
              </div>
              <div className="flex items-center gap-1">
                <button onClick={() => setQty(id, q - 1)} className="flex h-9 w-9 items-center justify-center rounded-lg border border-stone-300 bg-white" aria-label="Less">
                  {q === 1 ? <Trash2 className="h-4 w-4 text-red-600" /> : <Minus className="h-4 w-4" />}
                </button>
                <span className="w-7 text-center font-semibold">{q}</span>
                <button onClick={() => setQty(id, q + 1)} className="flex h-9 w-9 items-center justify-center rounded-lg border border-stone-300 bg-white" aria-label="More">
                  <Plus className="h-4 w-4" />
                </button>
              </div>
              <div className="w-14 text-right text-sm font-semibold">{rupees(p.selling_price_paise * q)}</div>
            </div>
          );
        })}
      </div>

      {entries.length > 0 && (
        <div className="mt-3 space-y-3 border-t border-stone-200 pt-3">
          <div className="space-y-1 text-sm">
            <div className="flex justify-between text-stone-600">
              <span>Subtotal</span>
              <span>{rupees(online && bill ? bill.subtotal_paise : localSubtotal)}</span>
            </div>
            {online &&
              bill?.discounts.map((d, i) => (
                <div key={i} className="flex justify-between text-leaf">
                  <span className="flex items-center gap-1 truncate pr-2">
                    {d.source === "REWARD" ? <Gift className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />} {d.label}
                  </span>
                  <span>−{rupees(d.amount_paise)}</span>
                </div>
              ))}
            {billError && <div className="rounded-lg bg-red-50 px-2.5 py-1.5 text-xs text-red-700">{billError}</div>}
          </div>

          {online && hasCustomer && bill?.loyalty && (
            <div
              className={cn(
                "rounded-xl px-3 py-2 text-xs",
                bill.loyalty.will_earn_stamp ? (bill.loyalty.will_unlock ? "bg-gold-100 text-gold-900 font-semibold" : "bg-leaf-light text-leaf") : "bg-stone-100 text-stone-600",
              )}
            >
              {bill.loyalty.will_earn_stamp
                ? bill.loyalty.will_unlock
                  ? `🎉 This bill unlocks ${bill.loyalty.will_unlock}!`
                  : `☕ Earns stamp ${bill.loyalty.lifetime_visits + 1}. ${Math.max((bill.loyalty.visits_to_next ?? 1) - 1, 0)} more to ${bill.loyalty.next_reward_name}`
                : bill.loyalty.note ?? "No stamp for this bill"}
            </div>
          )}
          {!online && <div className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800">Offline: offers and stamps are applied when this bill syncs.</div>}

          <div className="grid grid-cols-4 gap-1.5">
            {PAYMENTS.map((p) => (
              <button
                key={p.id}
                onClick={() => setPayment(p.id)}
                className={cn(
                  "flex flex-col items-center gap-1 rounded-xl border py-2 text-xs font-semibold transition",
                  payment === p.id ? "border-ink bg-ink text-gold-200" : "border-stone-200 bg-white text-stone-600",
                )}
              >
                <p.icon className="h-4 w-4" />
                {p.label}
              </button>
            ))}
          </div>

          <Button size="xl" className="w-full" onClick={onComplete} loading={completing} disabled={(online && (billLoading || !!billError)) || entries.length === 0}>
            {online ? "Complete" : "Save offline"} · {rupees(total)}
          </Button>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ success */

function SuccessModal({ result, customer, onClose }: { result: SaleResult | null; customer: CustomerSummary | null; onClose: () => void }) {
  if (!result) return null;
  const earned = result.new_rewards ?? [];
  const prog = result.loyalty?.progress;
  const waText = customer
    ? `Hi ${customer.name.split(" ")[0]}, thanks for visiting The Tea House! Bill ${result.invoice_number}: ${rupees(result.total_paise)}.` +
      (prog ? ` Your chai card: ${prog.cycle_position}/${prog.cycle_length}.` : "") +
      (earned.length ? ` You unlocked: ${earned.map((r) => r.name).join(", ")}!` : prog?.visits_to_next ? ` ${prog.visits_to_next} more visit(s) to ${prog.next_reward_name}.` : "")
    : "";
  return (
    <Modal
      open
      onClose={onClose}
      title={result.duplicate ? "Bill already saved" : "Payment recorded"}
      footer={
        <>
          <Button variant="outline" className="flex-1" onClick={printReceipt}>
            <Printer className="h-4 w-4" /> Print
          </Button>
          {customer && (
            <a
              className="flex-1"
              target="_blank"
              rel="noreferrer"
              href={`https://wa.me/91${customer.phone}?text=${encodeURIComponent(waText)}`}
            >
              <Button variant="success" className="w-full">
                <MessageCircle className="h-4 w-4" /> WhatsApp
              </Button>
            </a>
          )}
          <Button className="flex-1" onClick={onClose}>
            New sale
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-col items-center text-center">
          <CheckCircle2 className="h-14 w-14 text-leaf animate-pop" />
          <div className="mt-2 text-3xl font-bold">{rupees(result.total_paise)}</div>
          <div className="text-sm text-stone-500">
            {result.payment_method} · {result.invoice_number}
          </div>
        </div>
        {earned.length > 0 && (
          <div className="ink-panel gold-ring rounded-2xl p-4 text-center text-white animate-pop">
            <div className="text-3xl">🎉</div>
            <div className="mt-1 font-script text-2xl gold-text">Reward unlocked!</div>
            {earned.map((r) => (
              <div key={r.id} className="mt-1 font-semibold text-gold-100">
                {r.name}
              </div>
            ))}
            <div className="mt-1 text-xs text-stone-400">Added to {customer?.name.split(" ")[0]}'s wallet for the next visit</div>
          </div>
        )}
        {result.loyalty && (
          <div className={cn("rounded-xl px-3 py-2 text-center text-sm", result.loyalty.visit_added ? "bg-leaf-light text-leaf" : "bg-stone-100 text-stone-600")}>
            {result.loyalty.visit_added
              ? `Stamp added: ${prog?.cycle_position}/${prog?.cycle_length}${prog?.visits_to_next ? ` · ${prog.visits_to_next} to ${prog.next_reward_name}` : ""}`
              : result.loyalty.reason}
          </div>
        )}
        <ReceiptView receipt={result} />
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ page */

export default function Pos() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const { online, enqueue } = useOffline();
  const { data: prodData } = useQuery({ queryKey: ["products"], queryFn: () => api.get<{ items: Product[] }>("/products") });
  const { data: catData } = useQuery({ queryKey: ["categories"], queryFn: () => api.get<{ items: Category[] }>("/product-categories") });
  const products = useMemo(() => new Map((prodData?.items ?? []).map((p) => [p.id, p])), [prodData]);

  const [category, setCategory] = useState<string>("ALL");
  const [customer, setCustomer] = useState<CustomerSummary | null>(null);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [rewardIds, setRewardIds] = useState<string[]>([]);
  const [payment, setPayment] = useState<string>(() => localStorage.getItem("tth-payment") ?? "UPI");
  const [bill, setBill] = useState<Bill | null>(null);
  const [billError, setBillError] = useState<string | null>(null);
  const [billLoading, setBillLoading] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [result, setResult] = useState<SaleResult | null>(null);
  const [resultCustomer, setResultCustomer] = useState<CustomerSummary | null>(null);
  const [scanOpen, setScanOpen] = useState(false);
  const [registerPhone, setRegisterPhone] = useState<string | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const keyRef = useRef(uid());

  // Deep links: ?customer=, ?reward=, ?register=1, ?scan=1
  useEffect(() => {
    const cid = params.get("customer");
    const rid = params.get("reward");
    if (params.get("scan")) setScanOpen(true);
    if (params.get("register")) setRegisterPhone("");
    if (cid) {
      api
        .get<CustomerSummary>(`/customers/${cid}`)
        .then((c) => {
          setCustomer(c);
          if (rid) {
            const r = c.available_rewards.find((x) => x.id === rid);
            if (r) applyReward(r, true);
          }
        })
        .catch((e) => toast.error(errorText(e)));
    }
    if (cid || params.get("scan") || params.get("register")) setParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => localStorage.setItem("tth-payment", payment), [payment]);

  const items = useMemo(() => Object.entries(cart).filter(([, q]) => q > 0).map(([product_id, quantity]) => ({ product_id, quantity })), [cart]);
  const itemCount = items.reduce((s, i) => s + i.quantity, 0);

  // Server-side preview (prices, campaign discounts, rewards, loyalty).
  useEffect(() => {
    if (!online || items.length === 0) {
      setBill(null);
      setBillError(null);
      return;
    }
    setBillLoading(true);
    const t = setTimeout(async () => {
      try {
        const b = await api.post<Bill>("/transactions/preview", { customer_id: customer?.id ?? null, items, reward_ids: rewardIds });
        setBill(b);
        setBillError(null);
      } catch (e) {
        setBillError(errorText(e));
      } finally {
        setBillLoading(false);
      }
    }, 200);
    return () => clearTimeout(t);
  }, [items, rewardIds, customer, online]);

  const setQty = (id: string, q: number) => setCart((c) => ({ ...c, [id]: Math.max(0, Math.min(99, q)) }));
  const add = (p: Product) => setQty(p.id, (cart[p.id] ?? 0) + 1);

  const applyReward = useCallback(
    (r: Reward, forceOn = false) => {
      setRewardIds((ids) => {
        if (ids.includes(r.id) && !forceOn) return ids.filter((x) => x !== r.id);
        if (ids.includes(r.id)) return ids;
        if (r.reward_type === "FREE_PRODUCT" && r.product_id) {
          setCart((c) => (c[r.product_id!] ? c : { ...c, [r.product_id!]: 1 }));
        }
        return [...ids, r.id];
      });
    },
    [],
  );

  const pickCustomer = useCallback((c: CustomerSummary) => {
    setCustomer(c);
    setRewardIds([]);
    if (c.available_rewards.length) toast.info(`${c.name.split(" ")[0]} has ${c.available_rewards.length} reward${c.available_rewards.length > 1 ? "s" : ""} ready`);
  }, []);

  const onScan = useCallback(
    async (text: string) => {
      setScanOpen(false);
      try {
        const r = await api.post<{ customer: CustomerSummary }>("/customers/lookup-qr", { token: text });
        pickCustomer(r.customer);
      } catch (e) {
        toast.error(errorText(e));
      }
    },
    [pickCustomer],
  );

  const reset = () => {
    setCart({});
    setRewardIds([]);
    setCustomer(null);
    setBill(null);
    setCartOpen(false);
    keyRef.current = uid();
  };

  const complete = async () => {
    if (!items.length) return;
    if (!online) {
      enqueue({
        idempotency_key: keyRef.current,
        customer_id: customer?.id ?? null,
        customer_name: customer?.name ?? null,
        items: items.map((i) => ({ ...i, name: products.get(i.product_id)?.name ?? "", unit_price_paise: products.get(i.product_id)?.selling_price_paise ?? 0 })),
        payment_method: payment,
        estimated_total_paise: items.reduce((s, i) => s + (products.get(i.product_id)?.selling_price_paise ?? 0) * i.quantity, 0),
        created_at: new Date().toISOString(),
      });
      toast.success("Saved offline. It will sync automatically when internet is back.");
      reset();
      return;
    }
    setCompleting(true);
    try {
      const res = await api.post<SaleResult>("/transactions", {
        customer_id: customer?.id ?? null,
        items,
        reward_ids: rewardIds,
        payment_method: payment,
        idempotency_key: keyRef.current,
      });
      setResult(res);
      setResultCustomer(customer);
      reset();
      qc.invalidateQueries({ queryKey: ["overview"] });
      qc.invalidateQueries({ queryKey: ["notifications-badge"] });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setCompleting(false);
    }
  };

  const cats = catData?.items ?? [];
  const visible = (prodData?.items ?? []).filter((p) => category === "ALL" || p.category_id === category);
  const total = online && bill ? bill.total_paise : items.reduce((s, i) => s + (products.get(i.product_id)?.selling_price_paise ?? 0) * i.quantity, 0);

  const cartPanel = (
    <CartPanel
      cart={cart}
      products={products}
      bill={bill}
      billError={billError}
      billLoading={billLoading}
      setQty={setQty}
      payment={payment}
      setPayment={setPayment}
      onComplete={complete}
      completing={completing}
      hasCustomer={!!customer}
      online={online}
    />
  );

  return (
    <div className="lg:grid lg:grid-cols-[1fr_380px] lg:gap-6">
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold">New sale</h1>
          {!online && (
            <span className="flex items-center gap-1.5 rounded-full bg-red-100 px-3 py-1 text-xs font-semibold text-red-700">
              <WifiOff className="h-3.5 w-3.5" /> Offline mode
            </span>
          )}
        </div>

        {customer ? (
          <CustomerPanel customer={customer} selectedRewards={rewardIds} onToggleReward={(r) => applyReward(r)} onClear={() => { setCustomer(null); setRewardIds([]); }} online={online} />
        ) : online ? (
          <CustomerPicker onPick={pickCustomer} onRegister={(p) => setRegisterPhone(p)} onScan={() => setScanOpen(true)} />
        ) : (
          <Card className="flex items-center gap-3 p-4 text-sm text-stone-600">
            <UserRound className="h-5 w-5" /> Customer lookup needs internet. Recording a walk-in sale.
          </Card>
        )}

        <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
          {[{ id: "ALL", name: "All" }, ...cats].map((c) => (
            <button
              key={c.id}
              onClick={() => setCategory(c.id)}
              className={cn(
                "h-10 shrink-0 rounded-full px-4 text-sm font-semibold transition",
                category === c.id ? "bg-ink text-gold-200" : "border border-stone-200 bg-white text-stone-600",
              )}
            >
              {c.name}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
          {visible.map((p) => {
            const q = cart[p.id] ?? 0;
            return (
              <button
                key={p.id}
                onClick={() => add(p)}
                className={cn(
                  "relative flex flex-col items-start rounded-2xl border bg-white p-3.5 text-left transition active:scale-[0.97]",
                  q ? "border-gold-500 ring-2 ring-gold-200" : "border-stone-200 hover:border-gold-300",
                )}
              >
                {q > 0 && <span className="absolute right-2.5 top-2.5 flex h-7 min-w-7 items-center justify-center rounded-full bg-ink px-1.5 text-sm font-bold text-gold-300">{q}</span>}
                <span className="text-4xl">{p.emoji ?? "🍵"}</span>
                <span className="mt-2 font-semibold leading-tight">{p.name}</span>
                <span className="mt-0.5 flex w-full items-center justify-between">
                  <span className="text-lg font-bold text-gold-700">{rupees(p.selling_price_paise)}</span>
                  <span className="flex h-8 w-8 items-center justify-center rounded-full gold-bg text-ink">
                    <Plus className="h-4 w-4" />
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Desktop cart */}
      <aside className="hidden lg:block">
        <div className="sticky top-20">
          <Card className="flex max-h-[calc(100vh-6.5rem)] flex-col p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-semibold">Bill</h2>
              {itemCount > 0 && (
                <button onClick={() => { setCart({}); setRewardIds([]); }} className="text-xs font-medium text-stone-500 hover:text-red-600">
                  Clear
                </button>
              )}
            </div>
            {cartPanel}
          </Card>
        </div>
      </aside>

      {/* Mobile cart bar + sheet */}
      {itemCount > 0 && (
        <div className="fixed inset-x-0 bottom-[68px] z-20 px-3 pb-2 lg:hidden">
          <button onClick={() => setCartOpen(true)} className="flex w-full items-center justify-between rounded-2xl bg-ink px-4 py-3.5 text-gold-100 shadow-xl">
            <span className="flex items-center gap-2 text-sm font-semibold">
              <span className="flex h-7 min-w-7 items-center justify-center rounded-full gold-bg px-1.5 text-ink">{itemCount}</span>
              View bill {rewardIds.length > 0 && "· reward applied"}
            </span>
            <span className="flex items-center gap-1 text-lg font-bold">
              {rupees(total)} <ChevronUp className="h-5 w-5" />
            </span>
          </button>
        </div>
      )}
      <Modal open={cartOpen} onClose={() => setCartOpen(false)} title={customer ? `Bill for ${customer.name.split(" ")[0]}` : "Bill (walk-in)"}>
        {cartPanel}
      </Modal>

      <QrScannerModal open={scanOpen} onClose={() => setScanOpen(false)} onScan={onScan} />
      <RegisterCustomerModal
        open={registerPhone !== null}
        initialPhone={registerPhone ?? ""}
        onClose={() => setRegisterPhone(null)}
        onDone={(c) => {
          setRegisterPhone(null);
          pickCustomer(c);
        }}
      />
      <SuccessModal result={result} customer={resultCustomer} onClose={() => setResult(null)} />
    </div>
  );
}
