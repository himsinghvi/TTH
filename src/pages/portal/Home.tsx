import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import { ChevronRight, Maximize2, MessageCircle, QrCode } from "lucide-react";
import { fmtPhone, greeting, relative } from "../../lib/format";
import { cardLink, usePortalPublicUrl } from "../../lib/cardLink";
import { toast } from "../../lib/toast";
import { ErrorState, Modal, PageLoader } from "../../components/ui";
import { StampCard } from "../../components/StampCard";
import { RewardCard } from "../../components/RewardCard";
import { darkCard, usePortalMe } from "./usePortal";

export default function PortalHome() {
  const { data, isLoading, error, refetch } = usePortalMe();
  const publicUrl = usePortalPublicUrl();
  const [bigQr, setBigQr] = useState(false);
  const seen = useRef<{ visits: number; rewards: number } | null>(null);

  useEffect(() => {
    if (!data?.loyalty) return;
    const now = { visits: data.loyalty.lifetime_visits, rewards: data.available_rewards.length };
    const before = seen.current;
    seen.current = now;
    if (!before) return;
    if (now.rewards > before.rewards) {
      setBigQr(false);
      toast.success(`🎉 You unlocked ${data.available_rewards[0]?.name ?? "a reward"}!`);
    } else if (now.visits > before.visits) {
      setBigQr(false);
      toast.success("☕ Stamp added. Enjoy your chai!");
    }
  }, [data]);

  if (isLoading) return <PageLoader />;
  if (error || !data) return <ErrorState error={error} onRetry={refetch} />;
  const { customer, loyalty } = data;
  const qrValue = data.qr_token ? cardLink(data.qr_token, publicUrl) : customer.customer_code;

  return (
    <div className="space-y-5">
      <div>
        <p className="text-sm text-stone-400">{greeting()},</p>
        <h1 className="text-2xl font-bold">{customer.name.split(" ")[0]} 👋</h1>
      </div>

      {loyalty ? (
        <StampCard progress={loyalty} name={customer.customer_code} />
      ) : (
        <div className={`${darkCard} p-5 text-center text-stone-400`}>The Chai Card is taking a short break. Your rewards are safe.</div>
      )}

      {data.available_rewards.length > 0 && (
        <div>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-semibold text-gold-200">🎁 Ready to enjoy</h2>
            <Link to="/my/rewards" className="text-xs text-stone-400">See all</Link>
          </div>
          <div className="space-y-2">
            {data.available_rewards.map((r) => <RewardCard key={r.id} reward={r} dark />)}
          </div>
          <p className="mt-2 text-center text-xs text-stone-500">Show your card at the counter and tell us which reward you'd like.</p>
        </div>
      )}

      <button onClick={() => setBigQr(true)} className={`${darkCard} flex w-full items-center gap-4 p-4 text-left`}>
        <div className="rounded-2xl bg-white p-2">
          <QRCodeSVG value={qrValue} size={76} level="M" />
        </div>
        <div className="flex-1">
          <div className="flex items-center gap-2 font-semibold"><QrCode className="h-4 w-4 text-gold-300" /> Show at the counter</div>
          <div className="text-sm text-stone-400">Staff scan this to add your stamp</div>
          <div className="mt-1 font-mono text-xs tracking-wider text-gold-300">{customer.customer_code}</div>
        </div>
        <Maximize2 className="h-5 w-5 text-stone-500" />
      </button>

      <Link to="/my/offers" className={`${darkCard} flex items-center justify-between p-4`}>
        <span><span className="block font-semibold">✨ Offers & contests</span><span className="text-sm text-stone-400">Lucky draws, combos and bring-a-friend</span></span>
        <ChevronRight className="h-5 w-5 text-stone-500" />
      </Link>

      <Link to="/my/offers" className={`${darkCard} flex items-center gap-4 p-4`}>
        <div className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-2xl bg-gold-400/10">
          <span className="text-xl font-bold leading-none text-gold-200">{data.referral_counts.total}</span>
          <span className="mt-0.5 text-[10px] text-stone-400">friends</span>
        </div>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">🤝 My referrals</span>
          <span className="block text-sm text-stone-400">
            {data.referral_counts.total === 0
              ? "Invite friends with your mobile number"
              : `${data.referral_counts.total} joined with your number · ${data.referral_counts.completed} treat${data.referral_counts.completed === 1 ? "" : "s"} earned`}
          </span>
          <span className="block font-mono text-xs tracking-wider text-gold-300">Code: {fmtPhone(customer.referral_code)}</span>
        </span>
        <ChevronRight className="h-5 w-5 text-stone-500" />
      </Link>

      {data.messages.length > 0 && (
        <div>
          <h2 className="mb-2 font-semibold text-gold-200">Messages from TTH</h2>
          <div className={`${darkCard} divide-y divide-white/5`}>
            {data.messages.slice(0, 5).map((m) => (
              <div key={m.id} className="flex gap-3 p-4">
                <MessageCircle className="mt-0.5 h-4 w-4 shrink-0 text-gold-400" />
                <div>
                  <p className="text-sm text-stone-200">{m.message}</p>
                  <p className="mt-0.5 text-[11px] text-stone-500">{relative(m.created_at)}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <Modal open={bigQr} onClose={() => setBigQr(false)} title="Your Chai Card" size="sm">
        <div className="flex flex-col items-center gap-3 pb-2 text-center text-ink">
          <div className="rounded-3xl border-4 border-gold-400 p-3">
            <QRCodeSVG value={qrValue} size={240} level="M" />
          </div>
          <div className="text-lg font-bold">{customer.name}</div>
          <div className="font-mono tracking-widest text-gold-700">{customer.customer_code}</div>
          <p className="text-sm text-stone-500">Or just tell us your mobile number. That works too!</p>
        </div>
      </Modal>
    </div>
  );
}
