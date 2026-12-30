import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Ban, Printer, RotateCcw } from "lucide-react";
import { api } from "../../lib/api";
import { fmtDateTime } from "../../lib/format";
import { errorText, toast } from "../../lib/toast";
import type { Receipt } from "../../lib/types";
import { Button, Card, ErrorState, PageLoader, ReasonDialog } from "../../components/ui";
import { ReceiptView, printReceipt } from "../../components/ReceiptView";

export default function SaleDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [action, setAction] = useState<"cancel" | "refund" | null>(null);
  const { data: t, isLoading, error } = useQuery({ queryKey: ["transaction", id], queryFn: () => api.get<Receipt>(`/transactions/${id}`) });
  if (isLoading) return <PageLoader />;
  if (error || !t) return <ErrorState error={error} />;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <button onClick={() => nav(-1)} className="inline-flex items-center gap-1 text-sm text-stone-500 hover:text-ink">
        <ArrowLeft className="h-4 w-4" /> Back
      </button>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{t.invoice_number}</h1>
          <p className="text-sm text-stone-500">
            {fmtDateTime(t.completed_at)} ·{" "}
            {t.customer ? <Link className="font-medium text-gold-700" to={`/admin/customers/${t.customer.id}`}>{t.customer.name}</Link> : "Walk-in"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={printReceipt}><Printer className="h-4 w-4" /> Print</Button>
          {t.transaction_status === "COMPLETED" && (
            <>
              <Button variant="outline" onClick={() => setAction("cancel")}><Ban className="h-4 w-4" /> Cancel bill</Button>
              <Button variant="danger" onClick={() => setAction("refund")}><RotateCcw className="h-4 w-4" /> Refund</Button>
            </>
          )}
        </div>
      </div>
      {t.transaction_status !== "COMPLETED" && (
        <Card className="border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {t.transaction_status === "REFUNDED" ? "Refunded" : "Cancelled"} on {fmtDateTime(t.cancelled_at)}: {t.cancel_reason}
        </Card>
      )}
      {t.note && <Card className="p-3 text-sm text-stone-600">{t.note}</Card>}
      <ReceiptView receipt={t} />

      <ReasonDialog
        open={!!action}
        onClose={() => setAction(null)}
        title={action === "refund" ? "Refund this bill?" : "Cancel this bill?"}
        description="The loyalty stamp from this bill is removed, unused rewards it unlocked are revoked, and any reward used on it goes back to the customer's wallet."
        confirmLabel={action === "refund" ? "Record refund" : "Cancel bill"}
        danger
        onConfirm={async (reason) => {
          try {
            const r = await api.post<Receipt & { visits_reversed: number; rewards_restored: string[] }>(`/transactions/${t.id}/${action}`, { reason });
            toast.success(`Bill ${action === "refund" ? "refunded" : "cancelled"}${r.visits_reversed ? " · stamp removed" : ""}${r.rewards_restored.length ? " · reward returned" : ""}`);
            qc.invalidateQueries({ queryKey: ["transaction", id] });
            qc.invalidateQueries({ queryKey: ["transactions"] });
            qc.invalidateQueries({ queryKey: ["overview"] });
          } catch (e) {
            toast.error(errorText(e));
          }
        }}
      />
    </div>
  );
}
