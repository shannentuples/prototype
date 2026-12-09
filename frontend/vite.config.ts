import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // Bind IPv4 loopback explicitly so 127.0.0.1 works (not only ::1).
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      // In local dev, the browser calls /api/... on Vite;
      // Vite forwards those requests to the Express backend.
      "/api": {
        target: "http://localhost:4000",
        changeOrigin: true,
      },
      "/health": {
        target: "http://localhost:4000",
        changeOrigin: true,
      },
    },
  },
});
