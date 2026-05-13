import { createRoot } from "react-dom/client";
import posthog from "posthog-js";
import "@/lib/logger";
import App from "./App.tsx";
import "./index.css";

// ── PostHog analytics ──────────────────────────────────────────────────────
// Direct connection to PostHog US Cloud. No reverse proxy needed.
posthog.init(import.meta.env.VITE_PUBLIC_POSTHOG_KEY, {
  api_host        : "https://us.i.posthog.com",
  ui_host         : "https://us.posthog.com",
  person_profiles : "identified_only",
  capture_pageview: false,   // fired manually in App.tsx on each route change
  capture_pageleave: true,
  enable_heatmaps : true,    // scroll depth tracking
});

createRoot(document.getElementById("root")!).render(<App />);
