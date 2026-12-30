import { Suspense } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { Gift, Home, Megaphone, Receipt, User } from "lucide-react";
import { BrandLockup } from "../components/Logo";
import { Footer } from "../components/Footer";
import { PageLoader, cn } from "../components/ui";

const NAV = [
  { to: "/my", label: "My Card", icon: Home, end: true },
  { to: "/my/rewards", label: "Rewards", icon: Gift },
  { to: "/my/offers", label: "Offers", icon: Megaphone },
  { to: "/my/visits", label: "Visits", icon: Receipt },
  { to: "/my/profile", label: "Profile", icon: User },
];

export default function PortalLayout() {
  return (
    <div className="min-h-screen bg-ink text-white">
      <div className="mx-auto min-h-screen max-w-lg">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between bg-ink/90 px-5 backdrop-blur">
          <BrandLockup compact />
        </header>
        <main className="px-5 pb-28 pt-2">
          <Suspense fallback={<PageLoader />}>
            <Outlet />
          </Suspense>
          <Footer dark className="mt-8" />
        </main>
        <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-white/10 bg-ink-2/95 backdrop-blur safe-bottom">
          <div className="mx-auto grid max-w-lg grid-cols-5">
            {NAV.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.end}
                className={({ isActive }) =>
                  cn("flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium", isActive ? "text-gold-300" : "text-stone-500")
                }
              >
                <n.icon className="h-5 w-5" />
                {n.label}
              </NavLink>
            ))}
          </div>
        </nav>
      </div>
    </div>
  );
}
