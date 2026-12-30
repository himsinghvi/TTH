import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Pencil, Plus } from "lucide-react";
import { api } from "../../lib/api";
import { rupees } from "../../lib/format";
import { errorText, toast } from "../../lib/toast";
import type { Category, Product } from "../../lib/types";
import { Button, Card, ErrorState, Field, Input, Modal, PageHeader, PageLoader, Select, Toggle, cn } from "../../components/ui";

const EMOJIS = ["🍵", "☕", "🖤", "🍋", "🥯", "🍪", "🍘", "🥠", "🍩", "🥪", "🧁", "🥛", "🍞", "🥐", "🍫", "🧋"];

function ProductModal({ open, onClose, product, categories }: { open: boolean; onClose: () => void; product: Product | null; categories: Category[] }) {
  const qc = useQueryClient();
  const [form, setForm] = useState(() => ({
    name: product?.name ?? "",
    category_id: product?.category_id ?? categories[0]?.id ?? "",
    price: product ? String(product.selling_price_paise / 100) : "",
    cost: product?.cost_price_paise != null ? String(product.cost_price_paise / 100) : "",
    emoji: product?.emoji ?? "🍵",
    description: product?.description ?? "",
  }));
  const [busy, setBusy] = useState(false);
  const valid = form.name.trim() && form.category_id && Number(form.price) >= 0 && form.price !== "";
  const save = async () => {
    setBusy(true);
    const body = {
      name: form.name.trim(), category_id: form.category_id, selling_price_paise: Math.round(Number(form.price) * 100),
      cost_price_paise: form.cost ? Math.round(Number(form.cost) * 100) : null, emoji: form.emoji, description: form.description || null,
    };
    try {
      if (product) await api.patch(`/products/${product.id}`, body);
      else await api.post("/products", body);
      toast.success(product ? "Item updated. Old bills keep their original price." : "Item added to the menu");
      qc.invalidateQueries({ queryKey: ["products"] });
      qc.invalidateQueries({ queryKey: ["products-all"] });
      onClose();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title={product ? `Edit ${product.name}` : "Add menu item"} footer={<Button className="w-full" size="lg" disabled={!valid} loading={busy} onClick={save}>Save</Button>}>
      <div className="space-y-4">
        <div>
          <span className="mb-1.5 block text-sm font-medium text-stone-700">Icon</span>
          <div className="flex flex-wrap gap-1.5">
            {EMOJIS.map((e) => (
              <button key={e} onClick={() => setForm({ ...form, emoji: e })} className={cn("h-11 w-11 rounded-xl border text-2xl", form.emoji === e ? "border-gold-500 bg-gold-50 ring-2 ring-gold-200" : "border-stone-200")}>
                {e}
              </button>
            ))}
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Masala Chai" /></Field>
          <Field label="Category">
            <Select value={form.category_id} onChange={(e) => setForm({ ...form, category_id: e.target.value })}>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <Field label="Selling price (₹)"><Input inputMode="decimal" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value.replace(/[^\d.]/g, "") })} /></Field>
          <Field label="Cost price (₹)" hint="Optional, for your own margin tracking"><Input inputMode="decimal" value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value.replace(/[^\d.]/g, "") })} /></Field>
        </div>
        {product && <p className="rounded-xl bg-cream px-3 py-2 text-xs text-stone-600">Changing the price only affects new bills. Past receipts keep the price they were sold at.</p>}
      </div>
    </Modal>
  );
}

export default function Products() {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Product | null | "new">(null);
  const [priceEdit, setPriceEdit] = useState<{ id: string; value: string } | null>(null);
  const { data: prods, isLoading, error } = useQuery({ queryKey: ["products-all"], queryFn: () => api.get<{ items: Product[] }>("/products?include_inactive=true") });
  const { data: cats } = useQuery({ queryKey: ["categories"], queryFn: () => api.get<{ items: Category[] }>("/product-categories") });

  const toggle = async (p: Product) => {
    try {
      await api.patch(`/products/${p.id}/status`, { is_active: !p.is_active });
      qc.invalidateQueries({ queryKey: ["products-all"] });
      qc.invalidateQueries({ queryKey: ["products"] });
      toast.success(`${p.name} ${p.is_active ? "hidden from" : "back on"} the menu`);
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  const savePrice = async (p: Product) => {
    if (!priceEdit) return;
    const v = Math.round(Number(priceEdit.value) * 100);
    setPriceEdit(null);
    if (isNaN(v) || v === p.selling_price_paise) return;
    try {
      await api.patch(`/products/${p.id}`, { selling_price_paise: v });
      qc.invalidateQueries({ queryKey: ["products-all"] });
      qc.invalidateQueries({ queryKey: ["products"] });
      toast.success(`${p.name} is now ${rupees(v)}`);
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  if (isLoading) return <PageLoader />;
  if (error) return <ErrorState error={error} />;
  const categories = cats?.items ?? [];

  return (
    <div>
      <PageHeader
        title="Menu & prices"
        subtitle="Tap a price to change it. Hidden items don't show at the counter."
        actions={<Button onClick={() => setEditing("new")}><Plus className="h-4 w-4" /> Add item</Button>}
      />
      <div className="space-y-5">
        {categories.map((cat) => {
          const items = (prods?.items ?? []).filter((p) => p.category_id === cat.id);
          return (
            <div key={cat.id}>
              <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">{cat.name}</h2>
              <Card className="divide-y divide-stone-100">
                {items.length === 0 && <p className="px-4 py-4 text-sm text-stone-400">No items</p>}
                {items.map((p) => (
                  <div key={p.id} className={cn("flex items-center gap-3 px-4 py-3", !p.is_active && "opacity-50")}>
                    <span className="text-3xl">{p.emoji ?? "🍵"}</span>
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold">{p.name}</div>
                      <div className="text-xs text-stone-500">{p.sku}{p.cost_price_paise != null ? ` · cost ${rupees(p.cost_price_paise)}` : ""}</div>
                    </div>
                    {priceEdit?.id === p.id ? (
                      <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); savePrice(p); }}>
                        <span className="text-stone-500">₹</span>
                        <Input autoFocus className="h-10 w-20" inputMode="decimal" value={priceEdit.value} onChange={(e) => setPriceEdit({ id: p.id, value: e.target.value.replace(/[^\d.]/g, "") })} onBlur={() => savePrice(p)} />
                        <Button size="sm" type="submit" variant="dark"><Check className="h-4 w-4" /></Button>
                      </form>
                    ) : (
                      <button onClick={() => setPriceEdit({ id: p.id, value: String(p.selling_price_paise / 100) })} className="rounded-lg px-3 py-1.5 text-lg font-bold text-gold-700 hover:bg-gold-50">
                        {rupees(p.selling_price_paise)}
                      </button>
                    )}
                    <div className="w-28"><Toggle checked={p.is_active} onChange={() => toggle(p)} label={<span className="text-xs text-stone-500">{p.is_active ? "On menu" : "Hidden"}</span>} /></div>
                    <Button size="sm" variant="ghost" onClick={() => setEditing(p)} aria-label="Edit"><Pencil className="h-4 w-4" /></Button>
                  </div>
                ))}
              </Card>
            </div>
          );
        })}
      </div>
      {editing && (
        <ProductModal key={editing === "new" ? "new" : editing.id} open onClose={() => setEditing(null)} product={editing === "new" ? null : editing} categories={categories} />
      )}
    </div>
  );
}
