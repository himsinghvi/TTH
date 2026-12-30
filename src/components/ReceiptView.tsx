import { fmtDateTime, rupees } from "../lib/format";
import type { Receipt } from "../lib/types";
import { Badge } from "./ui";
import { Logo } from "./Logo";

export function ReceiptView({ receipt, footer }: { receipt: Receipt; footer?: string }) {
  return (
    <div id="tth-receipt" className="mx-auto w-full max-w-sm rounded-2xl border border-dashed border-stone-300 bg-white p-5 font-mono text-[13px] text-ink">
      <div className="flex flex-col items-center text-center font-sans">
        <Logo size={52} />
        <div className="mt-2 font-script text-2xl text-gold-700">The Tea House</div>
        <div className="text-[11px] text-stone-500">{fmtDateTime(receipt.completed_at)}</div>
        <div className="text-[11px] text-stone-500">{receipt.invoice_number}</div>
        {receipt.transaction_status !== "COMPLETED" && <Badge status={receipt.transaction_status} className="mt-2" />}
      </div>
      {receipt.customer && (
        <div className="mt-3 border-t border-dashed border-stone-300 pt-2 text-xs">
          Customer: {receipt.customer.name} ({receipt.customer.customer_code})
        </div>
      )}
      <table className="mt-3 w-full border-t border-dashed border-stone-300">
        <tbody>
          {receipt.items.map((i) => (
            <tr key={i.product_id + i.unit_price_paise}>
              <td className="py-1 pr-2">
                {i.name} <span className="text-stone-500">×{i.quantity}</span>
              </td>
              <td className="py-1 text-right">{rupees(i.gross_paise)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 space-y-1 border-t border-dashed border-stone-300 pt-2">
        <div className="flex justify-between">
          <span>Subtotal</span>
          <span>{rupees(receipt.subtotal_paise)}</span>
        </div>
        {receipt.discounts.map((d, i) => (
          <div key={i} className="flex justify-between text-leaf">
            <span className="truncate pr-2">{d.label}</span>
            <span>−{rupees(d.amount_paise)}</span>
          </div>
        ))}
        <div className="flex justify-between pt-1 text-base font-bold">
          <span>Total</span>
          <span>{rupees(receipt.total_paise)}</span>
        </div>
        <div className="flex justify-between text-xs text-stone-500">
          <span>Paid by</span>
          <span>{receipt.payment_method}</span>
        </div>
      </div>
      <div className="mt-4 text-center font-sans text-[11px] text-stone-500">{footer ?? "Thank you for visiting The Tea House!"}</div>
    </div>
  );
}

export function printReceipt() {
  const node = document.getElementById("tth-receipt");
  if (!node) return;
  const w = window.open("", "_blank", "width=380,height=640");
  if (!w) return;
  const styles = Array.from(document.querySelectorAll("style,link[rel=stylesheet]")).map((n) => n.outerHTML).join("");
  w.document.write(`<html><head><title>Receipt</title>${styles}</head><body style="background:white;padding:12px">${node.outerHTML}</body></html>`);
  w.document.close();
  setTimeout(() => {
    w.focus();
    w.print();
  }, 400);
}
