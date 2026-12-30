import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { QRCodeSVG } from "qrcode.react";
import { AlertTriangle, ArrowLeft, Copy, MessageCircle, Printer, RefreshCw } from "lucide-react";
import { api } from "../../lib/api";
import { appOrigin, cardLink, isLocalOnly, useOwnerPublicUrl } from "../../lib/cardLink";
import { errorText, toast } from "../../lib/toast";
import type { CustomerSummary } from "../../lib/types";
import { Button, ErrorState, PageLoader, ReasonDialog } from "../../components/ui";

export default function CustomerCard() {
  const { id } = useParams();
  const qc = useQueryClient();
  const [regen, setRegen] = useState(false);
  const publicUrl = useOwnerPublicUrl();
  const { data: c, isLoading, error } = useQuery({ queryKey: ["customer", id], queryFn: () => api.get<CustomerSummary>(`/customers/${id}`) });
  if (isLoading) return <PageLoader />;
  if (error || !c) return <ErrorState error={error} />;
  const link = cardLink(c.qr_token, publicUrl);
  const localOnly = isLocalOnly(link);
  const wa = `https://wa.me/91${c.phone}?text=${encodeURIComponent(`Hi ${c.name.split(" ")[0]}! Here is your TTH loyalty card: ${link}`)}`;

  return (
    <div className="space-y-5">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <Link to={`/admin/customers/${c.id}`} className="inline-flex items-center gap-1 text-sm text-stone-500 hover:text-ink">
          <ArrowLeft className="h-4 w-4" /> {c.name}
        </Link>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => { navigator.clipboard.writeText(link); toast.success("Card link copied"); }}>
            <Copy className="h-4 w-4" /> Copy link
          </Button>
          <a href={wa} target="_blank" rel="noreferrer"><Button variant="success"><MessageCircle className="h-4 w-4" /> Send on WhatsApp</Button></a>
          <Button onClick={() => window.print()}><Printer className="h-4 w-4" /> Print card</Button>
        </div>
      </div>

      {localOnly && (
        <div className="no-print mx-auto flex max-w-xl items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <b>Scanning works at your counter, but a customer's phone can't open this link.</b> It points to <code>{appOrigin(publicUrl)}</code>, which only exists on this computer.
            Set the address phones should use in <Link to="/admin/settings" className="font-semibold underline">Settings → Shop → Public app address</Link> before printing cards.
          </div>
        </div>
      )}

      <div className="flex justify-center py-4">
        <div className="ink-panel gold-ring relative w-[340px] overflow-hidden rounded-3xl p-6 text-white print:shadow-none">
          <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-gold-400/15 blur-2xl" />
          <div className="flex items-center gap-3">
            <img src="/tth-logo-256.jpg" alt="" className="h-14 w-14 rounded-full gold-ring" />
            <div>
              <div className="font-script text-2xl gold-text">The Tea House</div>
              <div className="text-[10px] uppercase tracking-[0.25em] text-stone-400">Chai Card</div>
            </div>
          </div>
          <div className="mt-5 flex justify-center rounded-2xl bg-white p-4">
            <QRCodeSVG value={link} size={220} level="M" fgColor="#000000" bgColor="#ffffff" />
          </div>
          <div className="mt-4 text-center">
            <div className="text-lg font-semibold text-gold-100">{c.name}</div>
            <div className="font-mono text-sm tracking-widest text-stone-300">{c.customer_code}</div>
          </div>
          <div className="mt-4 grid grid-cols-5 gap-1.5">
            {Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="flex aspect-square items-center justify-center rounded-full border border-gold-400/40 text-xs text-gold-300/70">
                {i === 4 ? "🎁" : "☕"}
              </div>
            ))}
          </div>
          <p className="mt-3 text-center text-[11px] text-stone-400">Show this card at the counter. Every 5th visit earns a treat!</p>
        </div>
      </div>

      <div className="no-print mx-auto max-w-md text-center text-sm text-stone-500">
        The QR holds a private random code, not the phone number. If the card is lost, issue a new one; the old QR stops working and the customer keeps all visits and rewards.
        <div className="mt-3">
          <Button variant="outline" onClick={() => setRegen(true)}><RefreshCw className="h-4 w-4" /> Replace lost card</Button>
        </div>
      </div>

      <ReasonDialog
        open={regen}
        onClose={() => setRegen(false)}
        title="Issue a new QR card?"
        description="The old card's QR code will stop working immediately."
        confirmLabel="Issue new card"
        requireReason={false}
        onConfirm={async () => {
          try {
            await api.post(`/customers/${c.id}/qr/regenerate`);
            qc.invalidateQueries({ queryKey: ["customer", id] });
            toast.success("New card issued");
          } catch (e) {
            toast.error(errorText(e));
          }
        }}
      />
    </div>
  );
}
