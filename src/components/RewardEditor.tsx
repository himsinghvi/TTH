import type { Product } from "../lib/types";
import { rupees } from "../lib/format";
import { Field, Input, Select, cn } from "./ui";

export interface RewardConfig {
  type?: "FREE_PRODUCT" | "MAX_VALUE_ITEM" | "FLAT_DISCOUNT";
  product_id?: string;
  max_value_paise?: number;
  value_paise?: number;
  category_names?: string[];
  validity_days?: number | null;
  name?: string;
}

export function describeReward(r: RewardConfig | undefined, products: Product[]) {
  if (!r || !r.type) return r?.name || "—";
  if (r.name) return r.name;
  if (r.type === "FREE_PRODUCT") {
    const p = products.find((x) => x.id === r.product_id);
    return p ? `Free ${p.name}${products.filter((x) => x.name === p.name).length > 1 ? ` (${rupees(p.selling_price_paise)})` : ""}` : "Free item";
  }
  if (r.type === "MAX_VALUE_ITEM") return `Any drink up to ${rupees(r.max_value_paise)}`;
  return `${rupees(r.value_paise)} off`;
}

const TYPES = [
  { id: "FREE_PRODUCT", label: "Free item", icon: "🎁" },
  { id: "MAX_VALUE_ITEM", label: "Any drink up to ₹", icon: "🥤" },
  { id: "FLAT_DISCOUNT", label: "₹ off voucher", icon: "🏷️" },
] as const;

export function RewardEditor({ value, onChange, products, compact, showName = true }: {
  value: RewardConfig; onChange: (v: RewardConfig) => void; products: Product[]; compact?: boolean; showName?: boolean;
}) {
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-2">
        {TYPES.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() =>
              onChange({
                ...value,
                type: t.id,
                product_id: t.id === "FREE_PRODUCT" ? value.product_id ?? products[0]?.id : undefined,
                max_value_paise: t.id === "MAX_VALUE_ITEM" ? value.max_value_paise ?? 3000 : undefined,
                category_names: t.id === "MAX_VALUE_ITEM" ? ["Tea", "Coffee"] : undefined,
                value_paise: t.id === "FLAT_DISCOUNT" ? value.value_paise ?? 500 : undefined,
              })
            }
            className={cn(
              "flex flex-col items-center gap-1 rounded-xl border px-2 py-2.5 text-center text-xs font-semibold transition",
              value.type === t.id ? "border-gold-500 bg-gold-50 ring-2 ring-gold-200" : "border-stone-200 bg-white",
            )}
          >
            <span className="text-xl">{t.icon}</span>
            {t.label}
          </button>
        ))}
      </div>
      <div className={cn("grid gap-3", compact ? "grid-cols-2" : "sm:grid-cols-2")}>
        {value.type === "FREE_PRODUCT" && (
          <Field label="Free item">
            <Select value={value.product_id ?? ""} onChange={(e) => onChange({ ...value, product_id: e.target.value })}>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.emoji} {p.name} ({rupees(p.selling_price_paise)})
                </option>
              ))}
            </Select>
          </Field>
        )}
        {value.type === "MAX_VALUE_ITEM" && (
          <Field label="Up to (₹)" hint="Any tea or coffee up to this price">
            <Input inputMode="numeric" value={value.max_value_paise ? value.max_value_paise / 100 : ""} onChange={(e) => onChange({ ...value, max_value_paise: Number(e.target.value.replace(/\D/g, "")) * 100 })} />
          </Field>
        )}
        {value.type === "FLAT_DISCOUNT" && (
          <Field label="Voucher amount (₹)">
            <Input inputMode="numeric" value={value.value_paise ? value.value_paise / 100 : ""} onChange={(e) => onChange({ ...value, value_paise: Number(e.target.value.replace(/\D/g, "")) * 100 })} />
          </Field>
        )}
        {value.type && (
          <Field label="Valid for (days)" hint="Leave empty for no expiry">
            <Input inputMode="numeric" value={value.validity_days ?? ""} onChange={(e) => onChange({ ...value, validity_days: e.target.value ? Number(e.target.value.replace(/\D/g, "")) : null })} />
          </Field>
        )}
        {showName && value.type && (
          <Field label="Display name (optional)" className={compact ? "col-span-2" : "sm:col-span-2"}>
            <Input placeholder={describeReward({ ...value, name: undefined }, products)} value={value.name ?? ""} onChange={(e) => onChange({ ...value, name: e.target.value || undefined })} />
          </Field>
        )}
      </div>
    </div>
  );
}
