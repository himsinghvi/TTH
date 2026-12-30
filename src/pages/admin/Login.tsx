import { useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { ArrowLeft, Eye, EyeOff } from "lucide-react";
import { api } from "../../lib/api";
import { useOwnerAuth, type OwnerUser } from "../../lib/auth";
import { errorText } from "../../lib/toast";
import { Button, Field, Input } from "../../components/ui";
import { Logo } from "../../components/Logo";
import { Footer } from "../../components/Footer";

export default function OwnerLogin() {
  const { token, login } = useOwnerAuth();
  const nav = useNavigate();
  const loc = useLocation() as { state?: { from?: string } };
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (token) return <Navigate to="/admin" replace />;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ access_token: string; data: OwnerUser }>("/auth/login", { email, password });
      login(res.access_token, res.data);
      nav(loc.state?.from ?? "/admin", { replace: true });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen">
      <div className="ink-panel relative hidden flex-1 flex-col items-center justify-center overflow-hidden p-12 lg:flex">
        <div className="pointer-events-none absolute -left-20 top-20 h-96 w-96 rounded-full bg-gold-400/10 blur-3xl" />
        <img src="/tth-logo.jpg" alt="" className="relative h-72 w-72 rounded-full gold-ring" />
        <p className="relative mt-8 max-w-sm text-center text-stone-300">
          Billing, loyalty cards, rewards and campaigns for The Tea House. All in one place.
        </p>
      </div>
      <div className="flex flex-1 flex-col justify-center px-6 py-10 sm:px-12">
        <div className="mx-auto w-full max-w-sm">
          <Link to="/" className="mb-8 inline-flex items-center gap-1 text-sm text-stone-500 hover:text-ink">
            <ArrowLeft className="h-4 w-4" /> Back
          </Link>
          <Logo size={64} className="lg:hidden" />
          <h1 className="mt-4 text-3xl font-bold">Owner login</h1>
          <p className="mt-1 text-stone-500">Welcome back to TTH.</p>
          <form onSubmit={submit} className="mt-8 space-y-4">
            <Field label="Email">
              <Input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="owner@tth.in" required autoFocus />
            </Field>
            <Field label="Password">
              <div className="relative">
                <Input
                  type={show ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className="pr-12"
                />
                <button type="button" onClick={() => setShow(!show)} className="absolute right-3 top-3 text-stone-400" aria-label="Show password">
                  {show ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                </button>
              </div>
            </Field>
            {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <Button type="submit" size="lg" className="w-full" loading={busy}>
              Log in
            </Button>
          </form>
          {import.meta.env.DEV && (
            <p className="mt-6 rounded-xl bg-gold-50 px-3 py-2 text-xs text-gold-800">
              Demo login: <b>owner@tth.in</b> / <b>TeaHouse@123</b>
            </p>
          )}
          <Footer className="mt-10" />
        </div>
      </div>
    </div>
  );
}
