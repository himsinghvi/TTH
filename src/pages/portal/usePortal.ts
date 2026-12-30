import { useQuery } from "@tanstack/react-query";
import { portalApi } from "../../lib/api";
import type { Customer, LoyaltyProgress, Reward } from "../../lib/types";

export interface PortalMe {
  customer: Customer;
  shop: { name: string; phone: string | null; address: string | null };
  loyalty: LoyaltyProgress | null;
  qr_token: string | null;
  available_rewards: Reward[];
  messages: { id: string; title: string; message: string; created_at: string }[];
  successful_referrals: number;
  referral_counts: { total: number; completed: number };
}

export function usePortalMe() {
  // Polls while the app is open so a stamp added at the counter shows up within seconds.
  return useQuery({ queryKey: ["portal-me"], queryFn: () => portalApi.get<PortalMe>("/portal/me"), refetchOnWindowFocus: true, refetchInterval: 8000 });
}

export const darkCard = "rounded-3xl border border-white/10 bg-white/[0.04]";
