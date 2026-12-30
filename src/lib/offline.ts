import { create } from "zustand";
import { persist } from "zustand/middleware";
import { api } from "./api";

export interface PendingSale {
  idempotency_key: string;
  customer_id: string | null;
  customer_name: string | null;
  items: { product_id: string; quantity: number; name: string; unit_price_paise: number }[];
  payment_method: string;
  estimated_total_paise: number;
  created_at: string;
  error?: string;
}

interface OfflineState {
  online: boolean;
  pending: PendingSale[];
  syncing: boolean;
  setOnline: (v: boolean) => void;
  enqueue: (s: PendingSale) => void;
  remove: (key: string) => void;
  sync: () => Promise<{ synced: number; failed: number }>;
}

export const useOffline = create<OfflineState>()(
  persist(
    (set, get) => ({
      online: typeof navigator === "undefined" ? true : navigator.onLine,
      pending: [],
      syncing: false,
      setOnline: (online) => set({ online }),
      enqueue: (s) => set({ pending: [...get().pending, s] }),
      remove: (key) => set({ pending: get().pending.filter((p) => p.idempotency_key !== key) }),
      sync: async () => {
        if (get().syncing || !get().pending.length) return { synced: 0, failed: 0 };
        set({ syncing: true });
        let synced = 0;
        let failed = 0;
        for (const sale of [...get().pending]) {
          try {
            // The server re-prices the bill; the idempotency key prevents duplicates on retry.
            await api.post("/transactions", {
              customer_id: sale.customer_id,
              items: sale.items.map(({ product_id, quantity }) => ({ product_id, quantity })),
              reward_ids: [],
              payment_method: sale.payment_method,
              idempotency_key: sale.idempotency_key,
              is_offline: true,
              note: `Recorded offline at ${new Date(sale.created_at).toLocaleString("en-IN")}`,
            });
            get().remove(sale.idempotency_key);
            synced++;
          } catch (e: any) {
            if (e?.status === 0) break;
            failed++;
            set({
              pending: get().pending.map((p) =>
                p.idempotency_key === sale.idempotency_key ? { ...p, error: e?.message ?? "Sync failed" } : p,
              ),
            });
          }
        }
        set({ syncing: false });
        return { synced, failed };
      },
    }),
    { name: "tth-offline-queue", partialize: (s) => ({ pending: s.pending }) },
  ),
);

export function initOfflineListeners() {
  const update = () => {
    useOffline.getState().setOnline(navigator.onLine);
    if (navigator.onLine) useOffline.getState().sync();
  };
  window.addEventListener("online", update);
  window.addEventListener("offline", update);
}
