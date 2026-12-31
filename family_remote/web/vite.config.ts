import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    proxy: { "/api": { target: "http://localhost:8099", ws: true } },
  },
  build: {
    // three.js is split out automatically because HouseView is lazy-loaded.
    chunkSizeWarningLimit: 1500,
  },
});
