import { createRoot } from "react-dom/client";
import posthog from "posthog-js";
import "@/lib/logger";
import App from "./App.tsx";
import "./index.css";

// ── PostHog analytics ──────────────────────────────────────────────────────
// api_host points to /ingest — a reverse proxy in vercel.json that routes
// requests through our own domain. This prevents ad blockers from blocking
// PostHog and means PostHog never needs to be in the CSP directly.
posthog.init(import.meta.env.VITE_PUBLIC_POSTHOG_KEY, {
  api_host          : "/ingest",
  ui_host           : "https://us.posthog.com",
  person_profiles   : "identified_only",
  capture_pageview  : false,  // fired manually in App.tsx on each route change
  capture_pageleave : true,   // fires $pageleave when user navigates away
  enable_heatmaps   : true,   // enables scroll depth tracking for web analytics
});

createRoot(document.getElementById("root")!).render(<App />);
