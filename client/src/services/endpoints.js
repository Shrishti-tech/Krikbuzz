// Single source for backend URLs. vite.config.js resolves VITE_API_URL (or the
// localhost default for local runs) and injects it as __KRIKBUZZ_API_URL__; it
// refuses a Vercel build without an https value.
export function normalizeApiUrl(raw) {
  if (typeof raw !== "string" || !raw.trim()) throw new Error("VITE_API_URL is not configured");
  return raw.trim().replace(/\/+$/, "");
}

// The WebSocket endpoint lives at /ws on the API host. An https API always maps
// to wss, so an HTTPS page never opens an insecure socket.
export function toWebSocketUrl(apiUrl, matchId) {
  const parsed = new URL(apiUrl);
  parsed.protocol = parsed.protocol === "https:" ? "wss:" : "ws:";
  parsed.pathname = "/ws";
  parsed.search = "";
  parsed.hash = "";
  parsed.searchParams.set("matchId", matchId);
  return parsed;
}

// Undefined only outside Vite (Node unit tests import the pure helpers above).
// eslint-disable-next-line no-undef
export const API_URL = typeof __KRIKBUZZ_API_URL__ === "string" ? normalizeApiUrl(__KRIKBUZZ_API_URL__) : "";
