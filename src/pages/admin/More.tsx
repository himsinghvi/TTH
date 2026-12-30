import { Link, useNavigate } from "react-router-dom";
import { BarChart3, Bell, ChevronRight, Gift, LogOut, Megaphone, Package, QrCode, Receipt, Settings, Smartphone } from "lucide-react";
import { api } from "../../lib/api";
import { useOwnerAuth } from "../../lib/auth";
import { Card } from "../../components/ui";

const ITEMS = [
  { to: "/admin/campaigns", label: "Campaigns", help: "Offers, lucky draws, bring-a-friend", icon: Megaphone },
  { to: "/admin/shop-qr", label: "Shop QR", help: "Counter poster: customers scan to join", icon: QrCode },
  { to: "/admin/sales", label: "Bills", help: "Receipts, cancel or refund", icon: Receipt },
  { to: "/admin/rewards", label: "Rewards", help: "Free items waiting for customers", icon: Gift },
  { to: "/admin/notifications", label: "Messages", help: "WhatsApp queue and alerts", icon: Bell },
  { to: "/admin/reports", label: "Reports", help: "Sales, customers, campaigns", icon: BarChart3 },
  { to: "/admin/products", label: "Menu & prices", help: "Add items, change prices", icon: Package },
  { to: "/admin/settings", label: "Settings", help: "Chai Card, messages, account", icon: Settings },
];

export default function More() {
  const { user, logout } = useOwnerAuth();
  const nav = useNavigate();
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">More</h1>
        <p className="text-sm text-stone-500">Signed in as {user?.name}</p>
      </div>
      <Card className="divide-y divide-stone-100">
        {ITEMS.map((i) => (
          <Link key={i.to} to={i.to} className="flex items-center gap-3 px-4 py-4 hover:bg-cream/60">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-cream text-gold-700"><i.icon className="h-5 w-5" /></span>
            <span className="flex-1">
              <span className="block font-medium">{i.label}</span>
              <span className="block text-xs text-stone-500">{i.help}</span>
            </span>
            <ChevronRight className="h-5 w-5 text-stone-300" />
          </Link>
        ))}
      </Card>
      <Card className="divide-y divide-stone-100">
        <a href="/my/login" target="_blank" rel="noreferrer" className="flex items-center gap-3 px-4 py-4 hover:bg-cream/60">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-cream text-gold-700"><Smartphone className="h-5 w-5" /></span>
          <span className="flex-1"><span className="block font-medium">Customer app</span><span className="block text-xs text-stone-500">What your customers see</span></span>
          <ChevronRight className="h-5 w-5 text-stone-300" />
        </a>
        <button
          onClick={() => {
            api.post("/auth/logout").catch(() => {});
            logout();
            nav("/admin/login");
          }}
          className="flex w-full items-center gap-3 px-4 py-4 text-left text-red-600 hover:bg-red-50"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-red-50"><LogOut className="h-5 w-5" /></span>
          <span className="font-medium">Log out</span>
        </button>
      </Card>
    </div>
  );
}
