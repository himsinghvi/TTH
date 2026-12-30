import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Share2 } from "lucide-react";
import { portalApi } from "../../lib/api";
import { fmtDate, fmtPhone, relative } from "../../lib/format";
import { appOrigin, usePortalPublicUrl } from "../../lib/cardLink";
import { errorText, toast } from "../../lib/toast";
import { CAMPAIGN_TYPE_META } from "../../lib/types";
import { Button, ErrorState, PageLoader, Textarea, cn } from "../../components/ui";
import { darkCard } from "./usePortal";

interface Offers {
  offers: { id: string; name: string; description: string | null; summary: string; campaign_type: string; end_at: string; prompt: string | null; time_window: { start: string; end: string } | null }[];
  draw_entries: { code: string; status: string; campaign_name: string | null; created_at: string }[];
  my_entries: { campaign_id: string; text: string; winner: boolean; created_at: string }[];
  referral_code: string;
  referral_counts: { total: number; completed: number };
  referrals: { name: string; status: string; created_at: string }[];
}

function EntryForm({ campaignId, prompt }: { campaignId: string; prompt: string }) {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="mt-3 space-y-2">
      <Textarea className="min-h-[70px]" placeholder={prompt} value={text} onChange={(e) => setText(e.target.value)} maxLength={500} />
      <Button size="sm" disabled={text.trim().length < 2} loading={busy} onClick={async () => {
        setBusy(true);
        try {
          await portalApi.post(`/portal/me/offers/${campaignId}/entry`, { text });
          toast.success("Entry submitted. Good luck! 🍀");
          setText("");
          qc.invalidateQueries({ queryKey: ["portal-offers"] });
        } catch (e) {
          toast.error(errorText(e));
        } finally {
          setBusy(false);
        }
      }}>Submit my answer</Button>
    </div>
  );
}

export default function PortalOffers() {
  const { data, isLoading, error } = useQuery({ queryKey: ["portal-offers"], queryFn: () => portalApi.get<Offers>("/portal/me/offers") });
  const publicUrl = usePortalPublicUrl();
  if (isLoading) return <PageLoader />;
  if (error || !data) return <ErrorState error={error} />;

  const link = `${appOrigin(publicUrl)}/join?ref=${data.referral_code}`;
  const shareText = `Join me at The Tea House! Get your free Chai Card and we both get a treat after your first visit. Use my number ${data.referral_code} as the referral code, or tap: ${link}`;
  const share = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: "The Tea House", text: shareText });
      } catch {
        /* user cancelled */
      }
    } else {
      window.open(`https://wa.me/?text=${encodeURIComponent(shareText)}`, "_blank", "noopener");
    }
  };
  const hasReferral = data.offers.some((o) => o.campaign_type === "REFERRAL");
  const liveDraws = data.draw_entries.filter((d) => d.status === "ENTERED" || d.status === "WON");

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold">Offers</h1>

      {data.offers.length === 0 ? (
        <div className={`${darkCard} p-8 text-center text-stone-400`}>No offers running right now. Check back soon!</div>
      ) : (
        <div className="space-y-3">
          {data.offers.map((o) => {
            const meta = CAMPAIGN_TYPE_META[o.campaign_type];
            const mine = data.my_entries.filter((e) => e.campaign_id === o.id);
            return (
              <div key={o.id} className={cn(darkCard, "p-4", o.campaign_type === "VISIT_BASED" && "gold-ring")}>
                <div className="flex items-start gap-3">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gold-400/10 text-2xl">{meta?.icon ?? "✨"}</span>
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-gold-100">{o.name}</div>
                    <p className="text-sm text-stone-300">{o.summary}</p>
                    {o.description && <p className="mt-1 text-xs text-stone-500">{o.description}</p>}
                    <p className="mt-1 text-[11px] text-stone-500">
                      {o.time_window ? `Daily ${o.time_window.start}–${o.time_window.end} · ` : ""}Till {fmtDate(o.end_at, { year: undefined })}
                    </p>
                  </div>
                </div>
                {o.campaign_type === "ENGAGEMENT" && o.prompt && (
                  <>
                    {mine.map((e, i) => (
                      <p key={i} className={cn("mt-3 rounded-xl px-3 py-2 text-sm italic", e.winner ? "bg-gold-400/20 text-gold-100" : "bg-white/5 text-stone-300")}>
                        “{e.text}” {e.winner && <b className="not-italic">🏆 Winner!</b>}
                      </p>
                    ))}
                    <EntryForm campaignId={o.id} prompt={o.prompt} />
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}

      {liveDraws.length > 0 && (
        <div>
          <h2 className="mb-2 font-semibold text-gold-200">🍀 My lucky coupons</h2>
          <div className="grid grid-cols-2 gap-2">
            {liveDraws.map((d) => (
              <div key={d.code} className={cn("rounded-2xl border border-dashed p-3 text-center", d.status === "WON" ? "border-gold-400 bg-gold-400/15" : "border-white/20")}>
                <div className="font-mono text-sm tracking-wider text-gold-300">{d.code}</div>
                <div className="mt-0.5 truncate text-[11px] text-stone-400">{d.campaign_name}</div>
                {d.status === "WON" && <div className="mt-1 text-xs font-bold text-gold-200">🏆 You won!</div>}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className={cn(darkCard, "p-5")}>
        <h2 className="font-semibold text-gold-200">🤝 Bring a friend</h2>
        <p className="mt-1 text-sm text-stone-300">
          {hasReferral ? "When your friend joins with your number and makes their first purchase, you both get a treat." : "Share your number. We'll reward you both during our next referral offer."}
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2 text-center">
          <div className="rounded-2xl bg-white/5 px-2 py-3">
            <div className="text-2xl font-bold text-gold-200">{data.referral_counts.total}</div>
            <div className="text-[11px] text-stone-400">Friends joined</div>
          </div>
          <div className="rounded-2xl bg-white/5 px-2 py-3">
            <div className="text-2xl font-bold text-gold-200">{data.referral_counts.completed}</div>
            <div className="text-[11px] text-stone-400">Treats earned</div>
          </div>
        </div>
        <p className="mt-4 text-xs text-stone-400">Your referral code is your mobile number</p>
        <div className="mt-1.5 flex items-center gap-2">
          <div className="flex-1 rounded-xl border border-dashed border-gold-400/50 bg-gold-400/5 px-4 py-3 text-center font-mono text-lg tracking-widest text-gold-200">{fmtPhone(data.referral_code)}</div>
          <button
            onClick={() => navigator.clipboard?.writeText(link).then(() => toast.success("Invite link copied"))}
            className="flex h-12 w-12 items-center justify-center rounded-xl bg-white/10"
            aria-label="Copy link"
          >
            <Copy className="h-5 w-5" />
          </button>
        </div>
        <Button className="mt-3 w-full" size="lg" onClick={share}><Share2 className="h-5 w-5" /> Invite on WhatsApp</Button>
        {data.referrals.length > 0 && (
          <div className="mt-4 space-y-1.5 border-t border-white/10 pt-3">
            {data.referrals.map((r, i) => (
              <div key={i} className="flex justify-between text-sm">
                <span>{r.name}</span>
                <span className={r.status === "COMPLETED" ? "text-green-400" : "text-stone-500"}>{r.status === "COMPLETED" ? "✓ Treat earned" : `Joined ${relative(r.created_at)}, waiting for first visit`}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
