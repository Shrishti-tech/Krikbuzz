import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

// Fails a production build whose API URL would break on a hosted HTTPS page.
// Local builds without VITE_API_URL keep the localhost default for preview testing;
// a Vercel build (VERCEL=1 is set by the platform) must provide it.
const LOCAL_API_URL = "http://localhost:5000/api";

// Resolves the backend URL baked into the bundle. Fails a production build whose
// API URL would break on a hosted HTTPS page. Local runs without VITE_API_URL get
// the localhost default from here, so hosted bundles never contain it; a Vercel
// build (the platform sets VERCEL=1) must provide VITE_API_URL.
function resolveApiUrl(command, mode) {
  const raw = loadEnv(mode, process.cwd(), "VITE_").VITE_API_URL?.trim();
  if (!raw) {
    if (command === "build" && process.env.VERCEL) throw new Error("VITE_API_URL must be set for a Vercel build, e.g. https://<backend-host>/api");
    if (command === "build") console.warn(`VITE_API_URL is not set: this build will call ${LOCAL_API_URL} (local preview only).`);
    return LOCAL_API_URL;
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("VITE_API_URL must be an absolute URL such as https://<backend-host>/api");
  }
  if (command === "build" && parsed.protocol !== "https:" && !(parsed.protocol === "http:" && LOCAL_HOSTS.has(parsed.hostname))) {
    throw new Error("VITE_API_URL must use https:// (http:// only for localhost) so HTTPS pages never make insecure API or WebSocket calls");
  }
  return raw;
}

export default defineConfig(({ command, mode }) => {
  const apiUrl = resolveApiUrl(command, mode);
  return {
    define: { __KRIKBUZZ_API_URL__: JSON.stringify(apiUrl) },
    plugins: [
      react(),
      VitePWA({
        strategies: "injectManifest",
        srcDir: "src",
        filename: "sw.js",
        registerType: "prompt",
        injectRegister: null,
        includeAssets: ["icons/icon-192.svg", "icons/icon-512.svg", "icons/icon-maskable-512.svg"],
        injectManifest: {
          globPatterns: ["**/*.{html,js,css,svg,woff2,png,ico}"],
          maximumFileSizeToCacheInBytes: 2 * 1024 * 1024
        },
        manifest: {
          name: "Krikbuzz Live",
          short_name: "Krikbuzz",
          description: "Every Ball. Every Emotion. Live.",
          start_url: "/",
          scope: "/",
          display: "standalone",
          theme_color: "#080f19",
          background_color: "#080f19",
          icons: [
            { src: "/icons/icon-192.svg", sizes: "192x192", type: "image/svg+xml", purpose: "any" },
            { src: "/icons/icon-512.svg", sizes: "512x512", type: "image/svg+xml", purpose: "any" },
            { src: "/icons/icon-maskable-512.svg", sizes: "512x512", type: "image/svg+xml", purpose: "maskable" }
          ]
        },
        devOptions: { enabled: true, type: "module" }
      })
    ],
    server: { port: 5173 }
  };
});
