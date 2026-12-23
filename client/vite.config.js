import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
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
});
