import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";
import { ViteImageOptimizer } from "vite-plugin-image-optimizer";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
    hmr: {
      overlay: false,
    },
  },
  plugins: [
    react(),
    mode === "development" && componentTagger(),
    // Compress all static images at build time.
    // These settings are near-lossless — visually identical to originals
    // but with significantly smaller file sizes.
    ViteImageOptimizer({
      png: {
        // zopfli lossless compression — same quality, smaller PNG
        quality: 100,
      },
      jpeg: {
        // 90 quality is visually indistinguishable from 100 at ~40% smaller size
        quality: 90,
        progressive: true,
      },
      jpg: {
        quality: 90,
        progressive: true,
      },
      webp: {
        // Lossless WebP — strictly no quality loss
        lossless: true,
      },
      avif: {
        lossless: true,
      },
      svg: {
        // Minify SVGs without touching paths
        plugins: [
          { name: "removeDoctype" },
          { name: "removeComments" },
          { name: "removeMetadata" },
          { name: "removeEmptyAttrs" },
          { name: "removeHiddenElems", params: { isHidden: false } },
        ],
      },
      // Only optimise images in the public/ directory
      includePublic: true,
      logStats: true,
    }),
  ].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
    dedupe: [
      "react", "react-dom",
      "react/jsx-runtime", "react/jsx-dev-runtime",
      "@tanstack/react-query", "@tanstack/query-core",
    ],
  },
}));
