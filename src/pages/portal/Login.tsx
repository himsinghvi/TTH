import { useEffect, useRef, useState } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Gift, Sparkles } from "lucide-react";
import { publicApi } from "../../lib/api";
import { useCustomerAuth } from "../../lib/auth";
import { errorText, toast } from "../../lib/toast";
import { Logo } from "../../components/Logo";
import { Footer } from "../../components/Footer";
import { Button, Field, Input, Select, cn } from "../../components/ui";

type Step = "phone" | "otp" | "register";

export default function PortalLogin() {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const { token, login } = useCustomerAuth();
  const [step, setStep] = useState<Step>("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [demo, setDemo] = useState<string | null>(null);
  const [isRegistered, setIsRegistered] = useState(true);
  const [regToken, setRegToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: "", date_of_birth: "", preferred_product_id: "", whatsapp_opt_in: false, referral_code: params.get("ref") ?? "" });
  const otpRef = useRef<HTMLInputElement>(null);
  const { data: shop } = useQuery({ queryKey: ["portal-shop"], queryFn: () => publicApi.get<{ name: string; tagline: string }>("/portal/shop") });
  const { data: menu } = useQuery({
    queryKey: ["portal-menu"],
    queryFn: () => publicApi.get<{ items: { id: string; name: string; category: string; price_paise: number; emoji: string }[] }>("/portal/menu"),
    enabled: step === "register",
  });

  useEffect(() => {
    if (step === "otp") otpRef.current?.focus();
  }, [step]);

  if (token && step !== "register") return <Navigate to="/my" replace />;
  const isJoin = !!params.get("ref") || window.location.pathname === "/join";

  const requestOtp = async () => {
    setBusy(true);
    try {
      const r = await publicApi.post<{ is_registered: boolean; demo_code?: string }>("/portal/auth/request-otp", { phone });
      setIsRegistered(r.is_registered);
      setDemo(r.demo_code ?? null);
      setCode("");
      setStep("otp");
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const verify = async (c = code) => {
    setBusy(true);
    try {
      const r = await publicApi.post<{ registered: boolean; access_token?: string; registration_token?: string }>("/portal/auth/verify-otp", { phone, code: c });
      if (r.registered && r.access_token) {
        login(r.access_token);
        nav("/my", { replace: true });
      } else {
        setRegToken(r.registration_token!);
        setStep("register");
      }
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const register = async () => {
    setBusy(true);
    try {
      const r = await publicApi.post<{ access_token: string }>("/portal/auth/register", {
        registration_token: regToken,
        name: form.name.trim(),
        date_of_birth: form.date_of_birth || null,
        preferred_product_id: form.preferred_product_id || null,
        whatsapp_opt_in: form.whatsapp_opt_in,
        referral_code: form.referral_code.trim() || null,
      });
      login(r.access_token);
      toast.success(`Welcome to ${shop?.name ?? "The Tea House"}! Your Chai Card is ready.`);
      nav("/my", { replace: true });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const validPhone = /^[6-9]\d{9}$/.test(phone);

  return (
    <div className="min-h-screen bg-ink text-white">
      <div className="mx-auto flex min-h-screen max-w-md flex-col px-6 py-8">
        {step !== "phone" && (
          <button onClick={() => setStep(step === "register" ? "otp" : "phone")} className="mb-4 inline-flex items-center gap-1 self-start text-sm text-stone-400">
            <ArrowLeft className="h-4 w-4" /> Back
          </button>
        )}
        <div className="flex flex-col items-center text-center">
          <Logo size={step === "register" ? 72 : 112} />
          <h1 className="mt-4 font-script text-4xl gold-text">{shop?.name ?? "The Tea House"}</h1>
          <p className="mt-1 text-sm text-stone-400">{shop?.tagline ?? "Every Sip. Every Visit. Every Smile."}</p>
        </div>

        {step === "phone" && (
          <div className="mt-10 space-y-5">
            <div className="rounded-3xl border border-gold-400/20 bg-white/5 p-5">
              <div className="flex items-center gap-2 text-gold-200"><Gift className="h-5 w-5" /> <b>{isJoin ? "Join the TTH Chai Card" : "Your Chai Card"}</b></div>
              <p className="mt-1 text-sm text-stone-300">Collect a stamp on every visit. Your 5th visit gets you a free tea.</p>
              {form.referral_code && <p className="mt-2 rounded-xl bg-gold-400/10 px-3 py-2 text-sm text-gold-200">🤝 A friend invited you: you'll both get a treat after your first visit.</p>}
            </div>
            <Field label={<span className="text-stone-300">Mobile number</span>}>
              <div className="flex gap-2">
                <span className="flex h-14 items-center rounded-xl border border-white/10 bg-white/5 px-3 text-stone-300">+91</span>
                <Input
                  className="h-14 text-lg tracking-wider"
                  inputMode="numeric"
                  autoComplete="tel-national"
                  placeholder="98765 43210"
                  maxLength={10}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))}
                  onKeyDown={(e) => e.key === "Enter" && validPhone && requestOtp()}
                  autoFocus
                />
              </div>
            </Field>
            <Button size="xl" className="w-full" disabled={!validPhone} loading={busy} onClick={requestOtp}>
              Continue <ArrowRight className="h-5 w-5" />
            </Button>
            <p className="text-center text-xs text-stone-500">We'll send a 6-digit code to verify it's you.</p>
          </div>
        )}

        {step === "otp" && (
          <div className="mt-10 space-y-5">
            <div className="text-center">
              <h2 className="text-xl font-semibold">Enter the code</h2>
              <p className="text-sm text-stone-400">Sent to +91 {phone}</p>
            </div>
            {demo && (
              <button onClick={() => { setCode(demo); verify(demo); }} className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-gold-400/50 bg-gold-400/10 px-4 py-3 text-sm text-gold-200">
                <Sparkles className="h-4 w-4" /> Demo mode: your code is <b className="tracking-widest">{demo}</b> (tap to use)
              </button>
            )}
            <Input
              ref={otpRef}
              className="h-16 text-center text-3xl font-bold tracking-[0.5em]"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => {
                const v = e.target.value.replace(/\D/g, "").slice(0, 6);
                setCode(v);
                if (v.length === 6) verify(v);
              }}
            />
            <Button size="xl" className="w-full" disabled={code.length !== 6} loading={busy} onClick={() => verify()}>
              {isRegistered ? "Open my card" : "Verify"}
            </Button>
            <button onClick={requestOtp} className="w-full text-center text-sm text-gold-300">Didn't get it? Send again</button>
          </div>
        )}

        {step === "register" && (
          <div className="mt-6 space-y-4">
            <div className="text-center">
              <h2 className="text-xl font-semibold">Create your Chai Card</h2>
              <p className="text-sm text-stone-400">Takes 20 seconds</p>
            </div>
            <Field label={<span className="text-stone-300">Your name</span>}>
              <Input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Rahul Sharma" />
            </Field>
            <Field label={<span className="text-stone-300">Birthday <span className="text-stone-500">(optional, for a birthday treat 🎂)</span></span>}>
              <Input type="date" max={new Date().toISOString().slice(0, 10)} value={form.date_of_birth} onChange={(e) => setForm({ ...form, date_of_birth: e.target.value })} />
            </Field>
            <Field label={<span className="text-stone-300">Favourite drink <span className="text-stone-500">(optional)</span></span>}>
              <Select value={form.preferred_product_id} onChange={(e) => setForm({ ...form, preferred_product_id: e.target.value })}>
                <option value="">Choose…</option>
                {menu?.items.filter((m) => m.category === "Tea" || m.category === "Coffee").map((m) => <option key={m.id} value={m.id}>{m.emoji} {m.name}</option>)}
              </Select>
            </Field>
            <Field label={<span className="text-stone-300">Friend's mobile number <span className="text-stone-500">(optional, if a friend invited you)</span></span>}>
              <Input inputMode="tel" placeholder="e.g. 98765 43210" value={form.referral_code} onChange={(e) => setForm({ ...form, referral_code: e.target.value })} />
            </Field>
            <button
              type="button"
              onClick={() => setForm({ ...form, whatsapp_opt_in: !form.whatsapp_opt_in })}
              className={cn("flex w-full items-start gap-3 rounded-2xl border p-4 text-left", form.whatsapp_opt_in ? "border-gold-400/60 bg-gold-400/10" : "border-white/10 bg-white/5")}
            >
              <span className={cn("mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border-2 text-xs", form.whatsapp_opt_in ? "border-gold-400 bg-gold-400 text-ink" : "border-white/30")}>{form.whatsapp_opt_in && "✓"}</span>
              <span className="text-sm text-stone-300">Yes, send me reward updates and offers from The Tea House on WhatsApp. I can stop anytime.</span>
            </button>
            <Button size="xl" className="w-full" disabled={form.name.trim().length < 2} loading={busy} onClick={register}>
              Get my Chai Card
            </Button>
          </div>
        )}

        <div className="mt-auto pt-10 text-center text-xs text-stone-600">
          Shop owner? <a href="/admin/login" className="text-stone-400 underline">Staff login</a>
        </div>
        <Footer dark className="pb-0" />
      </div>
    </div>
  );
}
