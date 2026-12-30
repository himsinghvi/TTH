import { useRef } from "react";
import { Link } from "react-router-dom";
import { QRCodeCanvas, QRCodeSVG } from "qrcode.react";
import { AlertTriangle, Copy, Download, ExternalLink, Printer } from "lucide-react";
import { appOrigin, customerLoginLink, isLocalOnly, useOwnerPublicUrl } from "../../lib/cardLink";
import { toast } from "../../lib/toast";
import { Button } from "../../components/ui";

const STEPS = [
  { icon: "📷", text: "Scan with your phone camera" },
  { icon: "📱", text: "Enter your mobile number and OTP" },
  { icon: "☕", text: "Show your Chai Card at the counter" },
];

export default function ShopQr() {
  const publicUrl = useOwnerPublicUrl();
  const link = customerLoginLink(publicUrl);
  const localOnly = isLocalOnly(link);
  const canvasWrap = useRef<HTMLDivElement>(null);

  const download = () => {
    const canvas = canvasWrap.current?.querySelector("canvas");
    if (!canvas) return;
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = "tth-chai-card-qr.png";
    a.click();
  };

  return (
    <div className="space-y-5">
      <div className="no-print flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Shop QR</h1>
          <p className="text-sm text-stone-500">Put this at the counter. Customers scan it to sign in or create their Chai Card.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => { navigator.clipboard.writeText(link); toast.success("Link copied"); }}>
            <Copy className="h-4 w-4" /> Copy link
          </Button>
          <Button variant="outline" onClick={download}><Download className="h-4 w-4" /> Download QR</Button>
          <Button onClick={() => window.print()}><Printer className="h-4 w-4" /> Print poster</Button>
        </div>
      </div>

      {localOnly && (
        <div className="no-print mx-auto flex max-w-xl items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <b>This QR opens only on this computer for now.</b> It points to <code>{appOrigin(publicUrl)}</code>. Once the app is online (e.g. on Vercel), it uses that address automatically,
            or set it in <Link to="/admin/settings" className="font-semibold underline">Settings → Shop → Public app address</Link>. Print the poster after that.
          </div>
        </div>
      )}

      <div className="flex justify-center py-2">
        <div className="ink-panel gold-ring relative w-full max-w-[420px] overflow-hidden rounded-3xl p-8 text-center text-white print:shadow-none">
          <div className="pointer-events-none absolute -right-20 -top-20 h-56 w-56 rounded-full bg-gold-400/15 blur-2xl" />
          <img src="/tth-logo-256.jpg" alt="" className="mx-auto h-20 w-20 rounded-full gold-ring" />
          <div className="mt-3 font-script text-3xl gold-text">The Tea House</div>
          <div className="mt-1 text-[11px] uppercase tracking-[0.3em] text-stone-400">Every sip · Every visit</div>
          <h2 className="mt-6 text-2xl font-bold text-gold-100">Get your free Chai Card</h2>
          <p className="mt-1 text-sm text-stone-300">Every 5th visit earns a treat</p>
          <div className="mx-auto mt-5 inline-flex rounded-2xl bg-white p-4">
            <QRCodeSVG value={link} size={240} level="M" fgColor="#000000" bgColor="#ffffff" />
          </div>
          <ol className="mx-auto mt-6 max-w-[300px] space-y-2.5 text-left text-sm">
            {STEPS.map((s, i) => (
              <li key={i} className="flex items-center gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-gold-400/40 bg-gold-400/10">{s.icon}</span>
                <span className="text-stone-200">{s.text}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>

      <div className="no-print mx-auto max-w-md text-center text-sm text-stone-500">
        <a href={link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 break-all font-medium text-gold-700 hover:underline">
          {link} <ExternalLink className="h-3.5 w-3.5 shrink-0" />
        </a>
        <p className="mt-2">New numbers are asked for a name and get a Chai Card straight away. Returning customers go straight to their card.</p>
      </div>

      <div ref={canvasWrap} className="hidden">
        <QRCodeCanvas value={link} size={1024} level="M" marginSize={4} fgColor="#000000" bgColor="#ffffff" />
      </div>
    </div>
  );
}
