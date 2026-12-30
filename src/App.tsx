import { lazy, Suspense, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useCustomerAuth, useOwnerAuth } from "./lib/auth";
import { PageLoader, Toaster } from "./components/ui";
import AdminLayout from "./layouts/AdminLayout";
import PortalLayout from "./layouts/PortalLayout";
import Landing from "./pages/Landing";

const OwnerLogin = lazy(() => import("./pages/admin/Login"));
const Dashboard = lazy(() => import("./pages/admin/Dashboard"));
const Pos = lazy(() => import("./pages/admin/Pos"));
const Customers = lazy(() => import("./pages/admin/Customers"));
const CustomerProfile = lazy(() => import("./pages/admin/CustomerProfile"));
const CustomerCard = lazy(() => import("./pages/admin/CustomerCard"));
const Sales = lazy(() => import("./pages/admin/Sales"));
const SaleDetail = lazy(() => import("./pages/admin/SaleDetail"));
const Products = lazy(() => import("./pages/admin/Products"));
const Campaigns = lazy(() => import("./pages/admin/Campaigns"));
const CampaignWizard = lazy(() => import("./pages/admin/CampaignWizard"));
const CampaignDetail = lazy(() => import("./pages/admin/CampaignDetail"));
const Rewards = lazy(() => import("./pages/admin/Rewards"));
const Notifications = lazy(() => import("./pages/admin/Notifications"));
const Reports = lazy(() => import("./pages/admin/Reports"));
const Settings = lazy(() => import("./pages/admin/Settings"));
const More = lazy(() => import("./pages/admin/More"));
const ShopQr = lazy(() => import("./pages/admin/ShopQr"));
const Stamp = lazy(() => import("./pages/admin/Stamp"));

const PortalLogin = lazy(() => import("./pages/portal/Login"));
const PortalCardLink = lazy(() => import("./pages/portal/CardLink"));
const PortalHome = lazy(() => import("./pages/portal/Home"));
const PortalRewards = lazy(() => import("./pages/portal/Rewards"));
const PortalVisits = lazy(() => import("./pages/portal/Visits"));
const PortalOffers = lazy(() => import("./pages/portal/Offers"));
const PortalProfile = lazy(() => import("./pages/portal/Profile"));

function RequireOwner({ children }: { children: ReactNode }) {
  const token = useOwnerAuth((s) => s.token);
  const loc = useLocation();
  if (!token) return <Navigate to="/admin/login" replace state={{ from: loc.pathname + loc.search }} />;
  return <>{children}</>;
}

function RequireCustomer({ children }: { children: ReactNode }) {
  const token = useCustomerAuth((s) => s.token);
  if (!token) return <Navigate to="/my/login" replace />;
  return <>{children}</>;
}

export default function App() {
  return (
    <>
      <Toaster />
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/" element={<Landing />} />

          <Route path="/admin/login" element={<OwnerLogin />} />
          <Route
            path="/admin"
            element={
              <RequireOwner>
                <AdminLayout />
              </RequireOwner>
            }
          >
            <Route index element={<Dashboard />} />
            <Route path="pos" element={<Pos />} />
            <Route path="customers" element={<Customers />} />
            <Route path="customers/:id" element={<CustomerProfile />} />
            <Route path="customers/:id/card" element={<CustomerCard />} />
            <Route path="sales" element={<Sales />} />
            <Route path="sales/:id" element={<SaleDetail />} />
            <Route path="products" element={<Products />} />
            <Route path="campaigns" element={<Campaigns />} />
            <Route path="campaigns/new" element={<CampaignWizard />} />
            <Route path="campaigns/:id" element={<CampaignDetail />} />
            <Route path="campaigns/:id/edit" element={<CampaignWizard />} />
            <Route path="rewards" element={<Rewards />} />
            <Route path="notifications" element={<Notifications />} />
            <Route path="reports" element={<Reports />} />
            <Route path="settings" element={<Settings />} />
            <Route path="more" element={<More />} />
            <Route path="shop-qr" element={<ShopQr />} />
            <Route path="stamp" element={<Stamp />} />
          </Route>

          <Route path="/my/login" element={<PortalLogin />} />
          <Route path="/join" element={<PortalLogin />} />
          <Route path="/my/card/:token" element={<PortalCardLink />} />
          <Route
            path="/my"
            element={
              <RequireCustomer>
                <PortalLayout />
              </RequireCustomer>
            }
          >
            <Route index element={<PortalHome />} />
            <Route path="rewards" element={<PortalRewards />} />
            <Route path="visits" element={<PortalVisits />} />
            <Route path="offers" element={<PortalOffers />} />
            <Route path="profile" element={<PortalProfile />} />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </>
  );
}
