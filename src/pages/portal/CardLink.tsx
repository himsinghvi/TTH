import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { publicApi } from "../../lib/api";
import { useCustomerAuth } from "../../lib/auth";
import { Logo } from "../../components/Logo";
import { Button, Spinner } from "../../components/ui";
import { Footer } from "../../components/Footer";

export default function CardLink() {
  const { token } = useParams();
  const nav = useNavigate();
  const login = useCustomerAuth((s) => s.login);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    publicApi
      .post<{ access_token: string }>("/portal/auth/card", { token })
      .then((r) => {
        if (cancelled) return;
        login(r.access_token);
        nav("/my", { replace: true });
      })
      .catch((e) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [token, login, nav]);

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center gap-5 bg-ink px-6 text-center text-white">
      <Logo size={96} />
      {error ? (
        <>
          <p className="max-w-xs text-stone-300">{error}</p>
          <Link to="/my/login"><Button size="lg">Log in with mobile number</Button></Link>
        </>
      ) : (
        <>
          <Spinner className="h-8 w-8" />
          <p className="text-stone-400">Opening your Chai Card…</p>
        </>
      )}
      <Footer dark className="absolute inset-x-0 bottom-0" />
    </div>
  );
}
