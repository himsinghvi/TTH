import { create } from "zustand";
import { persist } from "zustand/middleware";
import { configureScope } from "./api";

export interface OwnerUser {
  user_id: string;
  shop_id: string;
  name: string;
  email: string;
  role: string;
  shop_name: string | null;
}

interface OwnerAuth {
  token: string | null;
  user: OwnerUser | null;
  login: (token: string, user: OwnerUser) => void;
  setToken: (token: string) => void;
  logout: () => void;
}

export const useOwnerAuth = create<OwnerAuth>()(
  persist(
    (set) => ({
      token: null,
      user: null,
      login: (token, user) => set({ token, user }),
      setToken: (token) => set({ token }),
      logout: () => set({ token: null, user: null }),
    }),
    { name: "tth-owner" },
  ),
);

interface CustomerAuth {
  token: string | null;
  login: (token: string) => void;
  logout: () => void;
}

export const useCustomerAuth = create<CustomerAuth>()(
  persist(
    (set) => ({
      token: null,
      login: (token) => set({ token }),
      logout: () => set({ token: null }),
    }),
    { name: "tth-customer" },
  ),
);

configureScope(
  "owner",
  () => useOwnerAuth.getState().token,
  () => useOwnerAuth.getState().logout(),
  (token) => useOwnerAuth.getState().setToken(token),
);
configureScope(
  "customer",
  () => useCustomerAuth.getState().token,
  () => useCustomerAuth.getState().logout(),
  (token) => useCustomerAuth.getState().login(token),
);
