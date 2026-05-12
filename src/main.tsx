import { createRoot } from "react-dom/client";
import posthog from "posthog-js";
import "@/lib/logger"; // Initialize enterprise logger first
import App from "./App.tsx";
import "./index.css";

// ── PostHog analytics ──────────────────────────────────────────────────────
posthog.init(import.meta.env.VITE_PUBLIC_POSTHOG_KEY, {
  api_host: import.meta.env.VITE_PUBLIC_POSTHOG_HOST ?? "https://us.i.posthog.com",
  person_profiles: "identified_only",  // only create profiles for logged-in users
  capture_pageview: true,              // auto-track every page navigation
  capture_pageleave: true,             // track when users leave pages
});

createRoot(document.getElementById("root")!).render(<App />);
