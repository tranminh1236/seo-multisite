import { defineConfig } from "vite";
import preact from "@preact/preset-vite";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [preact(), tailwindcss()],
  build: { outDir: "dist", emptyOutDir: true },
  resolve: {
    alias: {
      react: "preact/compat",
      "react-dom": "preact/compat",
      "react/jsx-runtime": "preact/jsx-runtime",
      "react-dom/test-utils": "preact/test-utils",
    },
  },
  server: {
    watch: {
      ignored: ["**/.wrangler/**"],
    },
    proxy: {
      "/api": {
        target: `http://localhost:${process.env.OPENSEO_API_PORT || "8787"}`,
        changeOrigin: true,
      },
    },
  },
});
