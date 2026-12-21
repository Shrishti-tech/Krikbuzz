import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

export const useAuthStore = create(
  persist(
    (set) => ({
      token: null,
      user: null,
      loading: true,
      setCredentials: ({ token, user }) => set({ token, user, loading: false }),
      setUser: (user) => set({ user }),
      setLoading: (loading) => set({ loading }),
      logout: () => set({ token: null, user: null, loading: false })
    }),
    {
      name: "krikbuzz-session",
      storage: createJSONStorage(() => sessionStorage),
      partialize: (state) => ({ token: state.token, user: state.user })
    }
  )
);
