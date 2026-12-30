import { Link } from "react-router-dom";
import { ChevronRight, Coffee, Store } from "lucide-react";
import { useCustomerAuth, useOwnerAuth } from "../lib/auth";
import { Footer } from "../components/Footer";

export default function Landing() {
  const owner = useOwnerAuth((s) => s.token);
  const customer = useCustomerAuth((s) => s.token);
  return (
    <div className="ink-panel relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-6 py-12 text-white">
      <div className="pointer-events-none absolute -left-32 top-10 h-80 w-80 rounded-full bg-gold-400/10 blur-3xl" />
      <div className="pointer-events-none absolute -right-24 bottom-0 h-96 w-96 rounded-full bg-gold-600/10 blur-3xl" />
      <div className="relative flex flex-col items-center text-center">
        <img src="/tth-logo.jpg" alt="The Tea House" className="h-44 w-44 rounded-full gold-ring sm:h-56 sm:w-56" />
        <p className="mt-6 text-sm uppercase tracking-[0.3em] text-gold-200/80">Every Sip · Every Visit · Every Smile</p>
      </div>
      <div className="relative mt-10 grid w-full max-w-md gap-4">
        <Link
          to={customer ? "/my" : "/my/login"}
          className="group flex items-center gap-4 rounded-3xl gold-bg p-5 text-ink shadow-xl transition hover:brightness-105"
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-ink/90 text-gold-300">
            <Coffee className="h-6 w-6" />
          </span>
          <span className="flex-1 text-left">
            <span className="block text-lg font-bold">I'm a customer</span>
            <span className="block text-sm text-ink/70">See my chai card, rewards and offers</span>
          </span>
          <ChevronRight className="h-5 w-5 transition group-hover:translate-x-1" />
        </Link>
        <Link
          to={owner ? "/admin" : "/admin/login"}
          className="group flex items-center gap-4 rounded-3xl border border-white/15 bg-white/5 p-5 transition hover:bg-white/10"
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/10 text-gold-300">
            <Store className="h-6 w-6" />
          </span>
          <span className="flex-1 text-left">
            <span className="block text-lg font-bold text-gold-100">Shop owner</span>
            <span className="block text-sm text-stone-400">Billing, customers, campaigns & reports</span>
          </span>
          <ChevronRight className="h-5 w-5 text-stone-400 transition group-hover:translate-x-1" />
        </Link>
      </div>
      <p className="relative mt-10 text-xs text-stone-500">No app to install. Add TTH to your home screen from the browser menu.</p>
      <Footer dark className="relative mt-6" />
    </div>
  );
}
