import { useQuery } from "@tanstack/react-query";
import { api, publicApi } from "./api";

export function appOrigin(publicUrl?: string | null) {
  const u = (publicUrl ?? "").trim().replace(/\/+$/, "");
  return u || window.location.origin;
}

export function cardLink(token: string | null | undefined, publicUrl?: string | null) {
  return `${appOrigin(publicUrl)}/my/card/${token ?? ""}`;
}

/** Where the shop's counter QR sends customers: sign in with a mobile number, or create a Chai Card. */
export function customerLoginLink(publicUrl?: string | null) {
  return `${appOrigin(publicUrl)}/my/login`;
}

/** True when a link would only open on this computer (phones can't reach localhost). */
export function isLocalOnly(url: string) {
  try {
    const h = new URL(url).hostname;
    return h === "localhost" || h === "127.0.0.1" || h === "::1" || h.endsWith(".localhost");
  } catch {
    return false;
  }
}

export function useOwnerPublicUrl() {
  const { data } = useQuery({
    queryKey: ["settings"],
    queryFn: () => api.get<{ settings: { public_url?: string } }>("/settings"),
    staleTime: 5 * 60_000,
  });
  return data?.settings.public_url ?? "";
}

export function usePortalPublicUrl() {
  const { data } = useQuery({
    queryKey: ["portal-shop"],
    queryFn: () => publicApi.get<{ public_url?: string }>("/portal/shop"),
    staleTime: 5 * 60_000,
  });
  return data?.public_url ?? "";
}
