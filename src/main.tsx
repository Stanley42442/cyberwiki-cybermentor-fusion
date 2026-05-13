import { createRoot } from "react-dom/client";
import posthog from "posthog-js";
import "@/lib/logger";
import App from "./App.tsx";
import "./index.css";

// ── PostHog analytics ──────────────────────────────────────────────────────
// api_host points to /api/ingest — a Vercel Edge Function in api/ingest/[...slug].js
// that properly proxies ALL requests (GET and POST) to PostHog's servers.
// This prevents ad blockers from blocking tracking.
posthog.init(import.meta.env.VITE_PUBLIC_POSTHOG_KEY, {
  api_host        : "/api/ingest",
  ui_host         : "https://us.posthog.com",
  person_profiles : "identified_only",
  capture_pageview: false,   // fired manually in App.tsx on each route change
  capture_pageleave: true,
  enable_heatmaps : true,    // scroll depth tracking
});

createRoot(document.getElementById("root")!).render(<App />);
