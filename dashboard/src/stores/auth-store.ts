import { create } from "zustand";
import type { AuthMode, Principal } from "@/domain/types";

type AuthState = {
  principal: Principal | null;
  mode: AuthMode | null;
  setPrincipal: (principal: Principal | null, mode: AuthMode | null) => void;
  reset: () => void;
};

/** Holds the signed-in user profile only. The session secret stays in the httpOnly cookie. */
export const useAuthStore = create<AuthState>((set) => ({
  principal: null,
  mode: null,
  setPrincipal: (principal, mode) => set({ principal, mode }),
  reset: () => set({ principal: null, mode: null }),
}));
