import { api } from "./api";

export const authService = {
  signup: async (payload) => (await api.post("/auth/signup", payload)).data,
  login: async (payload) => (await api.post("/auth/login", payload)).data,
  me: async () => (await api.get("/auth/me")).data
};
