// src/App.tsx
import { useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes, useLocation } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThemeProvider } from "@/lib/theme-context";
import "@/lib/font-size"; // auto-applies saved font-size preference before first render
import { AuthProvider } from "@/lib/auth-context";
import { CoursesProvider } from "@/lib/courses-context";
import { ContributionsProvider } from "@/lib/contributions-context";
import posthog from "posthog-js";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { SupabaseHealthGate } from "@/components/SupabaseHealthGate";
import Index from "./pages/Index";
import Browse from "./pages/Browse";
import YearLevel from "./pages/YearLevel";
import CoursePage from "./pages/CoursePage";
import StudyNotePage from "./pages/StudyNotePage";
import Search from "./pages/Search";
import Contribute from "./pages/Contribute";
import Leaderboard from "./pages/Leaderboard";
import Profile from "./pages/Profile";
import Login from "./pages/Login";
import Signup from "./pages/Signup";
import AdminDashboard from "./pages/AdminDashboard";
import LessonCardsAdmin from "./pages/LessonCardsAdmin";
import TutorPage from "./pages/TutorPage";
import TutorSelectPage from "./pages/TutorSelectPage";
import CourseTutorPage from "./pages/CourseTutorPage";
import PastQuestionsPage from "./pages/PastQuestionsPage";
import DeptLandingPage from "./pages/DeptLandingPage";
import IssuesPage from "./pages/IssuesPage";
import NotFound from "./pages/NotFound";
import PlacementPage from "./pages/PlacementPage";
import PlacementPrompt from "./components/PlacementPrompt";
import { AI_V2 } from "./lib/featureFlags";
import SubscribePage from "./pages/SubscribePage";
import SessionPage from "./pages/SessionPage";
import ResetPassword from "./pages/ResetPassword";
import TermsOfService from "./pages/TermsOfService";
import PrivacyPolicy from "./pages/PrivacyPolicy";
import AboutUs from "./pages/AboutUs";
import NotificationsPage from "./pages/NotificationsPage";
import MySubmissionsPage from "./pages/MySubmissionsPage";
import LecturerJoinPage from "./pages/LecturerJoinPage";
import LecturerDashboard from "./pages/LecturerDashboard";
import LecturerAccessRoute from "./components/LecturerAccessRoute";

function PostHogPageTracker() {
  const location = useLocation();
  useEffect(() => {
    posthog.capture("$pageview", { $current_url: window.location.href });
  }, [location.pathname, location.search]);
  return null;
}


function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [pathname]);
  return null;
}

// ── Animated route wrapper — fast 150ms fade + tiny upward slide ─────────
function AnimatedRoutes() {
  const location = useLocation();
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={location.pathname}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -4 }}
        transition={{ duration: 0.15, ease: [0.25, 0.46, 0.45, 0.94] }}
        style={{ display: "contents" }}
      >
        <Routes location={location}>
          <Route path="/"                          element={<Index />} />
          <Route path="/browse"                    element={<Browse />} />
          <Route path="/year/:level"               element={<YearLevel />} />
          <Route path="/search"                    element={<Search />} />
          <Route path="/course/:id"                element={<CoursePage />} />
          <Route path="/course/:id/study-note"     element={<StudyNotePage />} />
          <Route path="/course/:id/past-questions" element={<PastQuestionsPage />} />
          <Route path="/course/:id/tutor"          element={<CourseTutorPage />} />
          <Route path="/contribute"                element={<Contribute />} />
          <Route path="/leaderboard"               element={<Leaderboard />} />
          <Route path="/profile"                   element={<Profile />} />
          <Route path="/login"                     element={<Login />} />
          <Route path="/signup"                    element={<Signup />} />
          <Route path="/reset-password"            element={<ResetPassword />} />
          <Route path="/admin"                     element={<AdminDashboard />} />
          <Route path="/lecturer/join"             element={<LecturerJoinPage />} />
          <Route path="/lecturer"                  element={<LecturerAccessRoute><LecturerDashboard /></LecturerAccessRoute>} />
          <Route path="/admin/lesson-cards"        element={<LessonCardsAdmin />} />
          <Route path="/issues"                    element={<IssuesPage />} />
          <Route path="/tutor"                     element={<TutorSelectPage />} />
          <Route path="/tutor/career"              element={<TutorPage />} />
          <Route path="/dept/:deptId"              element={<DeptLandingPage />} />
          <Route path="/subscribe"                 element={<SubscribePage />} />
          <Route path="/session"                   element={<SessionPage />} />
          <Route path="/terms"                       element={<TermsOfService />} />
          <Route path="/privacy"                     element={<PrivacyPolicy />} />
          <Route path="/about"                       element={<AboutUs />} />
          <Route path="/notifications"               element={<NotificationsPage />} />
          <Route path="/my-submissions"               element={<MySubmissionsPage />} />
          {AI_V2 && <Route path="/placement" element={<PlacementPage />} />}
          <Route path="*"                          element={<NotFound />} />
        </Routes>
      </motion.div>
    </AnimatePresence>
  );
}

const queryClient = new QueryClient();

const App = () => (
  <ErrorBoundary>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <TooltipProvider>
          <Toaster />
          <Sonner />
          <BrowserRouter>
            <PostHogPageTracker />
            <ScrollToTop />
            <SupabaseHealthGate>
              <AuthProvider>
                <CoursesProvider>
                  <ContributionsProvider>
                    <AnimatedRoutes />
                    {AI_V2 && <PlacementPrompt />}
                  </ContributionsProvider>
                </CoursesProvider>
              </AuthProvider>
            </SupabaseHealthGate>
          </BrowserRouter>
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  </ErrorBoundary>
);

export default App;
