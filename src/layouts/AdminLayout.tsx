import { Suspense, useEffect } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  BarChart3, Bell, Gift, LayoutDashboard, LogOut, Megaphone, Menu, Package, QrCode, Receipt, ScanLine, Settings, ShoppingBag, Users, WifiOff, RefreshCw,
} from "lucide-react";
import { api } from "../lib/api";
import { useOwnerAuth } from "../lib/auth";
import { useOffline } from "../lib/offline";
import { toast } from "../lib/toast";
import { BrandLockup } from "../components/Logo";
import { Footer } from "../components/Footer";
import { PageLoader, cn } from "../components/ui";

const NAV = [
  { to: "/admin", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/admin/stamp", label: "Scan & Stamp", icon: ScanLine },
  { to: "/admin/pos", label: "New Sale", icon: ShoppingBag },
  { to: "/admin/customers", label: "Customers", icon: Users },
  { to: "/admin/sales", label: "Bills", icon: Receipt },
  { to: "/admin/campaigns", label: "Campaigns", icon: Megaphone },
  { to: "/admin/rewards", label: "Rewards", icon: Gift },
  { to: "/admin/reports", label: "Reports", icon: BarChart3 },
  { to: "/admin/notifications", label: "Messages", icon: Bell },
  { to: "/admin/products", label: "Menu & Prices", icon: Package },
  { to: "/admin/shop-qr", label: "Shop QR", icon: QrCode },
  { to: "/admin/settings", label: "Settings", icon: Settings },
];

const MOBILE_NAV = [
  { to: "/admin", label: "Home", icon: LayoutDashboard, end: true },
  { to: "/admin/pos", label: "Sale", icon: ShoppingBag },
  { to: "/admin/stamp", label: "Stamp", icon: ScanLine, primary: true },
  { to: "/admin/customers", label: "Customers", icon: Users },
  { to: "/admin/more", label: "More", icon: Menu },
];

export default function AdminLayout() {
  const { user, logout } = useOwnerAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const { online, pending, syncing, sync } = useOffline();
  const { data: notif } = useQuery({
    queryKey: ["notifications-badge"],
    queryFn: () => api.get<{ unread: number; whatsapp_queued: number }>("/notifications?limit=1"),
    refetchInterval: 60_000,
    enabled: online,
  });

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [loc.pathname]);

  const doLogout = () => {
    api.post("/auth/logout").catch(() => {});
    logout();
    nav("/admin/login");
  };

  const bellCount = (notif?.unread ?? 0) + (notif?.whatsapp_queued ?? 0);
  const isPos = loc.pathname === "/admin/pos";

  return (
    <div className="min-h-screen lg:pl-64 print:pl-0">
      {/* Sidebar */}
      <aside className="no-print ink-panel fixed inset-y-0 left-0 z-30 hidden w-64 flex-col lg:flex">
        <div className="px-5 py-5">
          <BrandLockup />
        </div>
        <nav className="flex-1 space-y-1 overflow-y-auto px-3">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              className={({ isActive }) =>
                cn(
                  "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition",
                  isActive ? "bg-gold-400/15 text-gold-200" : "text-stone-300 hover:bg-white/5 hover:text-white",
                  n.to === "/admin/pos" && !isActive && "text-gold-300",
                )
              }
            >
              <n.icon className="h-5 w-5" />
              {n.label}
              {n.to === "/admin/notifications" && bellCount > 0 && (
                <span className="ml-auto rounded-full bg-gold-400 px-2 text-[11px] font-bold text-ink">{bellCount}</span>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-white/10 p-4">
          <div className="text-sm font-medium text-white">{user?.name}</div>
          <div className="truncate text-xs text-stone-400">{user?.email}</div>
          <button onClick={doLogout} className="mt-3 flex items-center gap-2 text-sm text-stone-300 hover:text-gold-200">
            <LogOut className="h-4 w-4" /> Log out
          </button>
        </div>
      </aside>

      {/* Top bar */}
      <header className="no-print sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-stone-200/70 bg-cream/90 px-4 backdrop-blur lg:px-8">
        <div className="lg:hidden">
          <BrandLockup compact light={false} />
        </div>
        <div className="hidden text-sm text-stone-500 lg:block">
          {new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" })}
        </div>
        <div className="flex items-center gap-2">
          {!online && (
            <span className="flex items-center gap-1.5 rounded-full bg-red-100 px-3 py-1 text-xs font-semibold text-red-700">
              <WifiOff className="h-3.5 w-3.5" /> Offline
            </span>
          )}
          {pending.length > 0 && (
            <button
              onClick={async () => {
                const r = await sync();
                if (r.synced) toast.success(`${r.synced} offline bill${r.synced > 1 ? "s" : ""} synced`);
                if (r.failed) toast.error(`${r.failed} bill${r.failed > 1 ? "s" : ""} need attention`);
              }}
              className="flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", syncing && "animate-spin")} /> {pending.length} to sync
            </button>
          )}
          <button onClick={() => nav("/admin/notifications")} className="relative rounded-full p-2 hover:bg-stone-200/60" aria-label="Notifications">
            <Bell className="h-5 w-5" />
            {bellCount > 0 && (
              <span className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">
                {bellCount > 99 ? "99+" : bellCount}
              </span>
            )}
          </button>
        </div>
      </header>

      <main className={cn("mx-auto w-full max-w-7xl px-4 py-5 lg:px-8 lg:py-7", isPos ? "pb-40 lg:pb-8" : "pb-28 lg:pb-10")}>
        <Suspense fallback={<PageLoader />}>
          <Outlet />
        </Suspense>
        <Footer className="mt-8" />
      </main>

      {/* Mobile bottom nav */}
      <nav className="no-print fixed inset-x-0 bottom-0 z-30 border-t border-white/10 bg-ink safe-bottom lg:hidden">
        <div className="grid grid-cols-5">
          {MOBILE_NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              className={({ isActive }) =>
                cn("flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium", isActive ? "text-gold-300" : "text-stone-400")
              }
            >
              {n.primary ? (
                <span className="-mt-6 flex h-14 w-14 items-center justify-center rounded-full gold-bg text-ink shadow-lg ring-4 ring-ink">
                  <n.icon className="h-6 w-6" />
                </span>
              ) : (
                <n.icon className="h-5 w-5" />
              )}
              {n.label}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}
