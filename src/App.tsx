// src/App.tsx
import { useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes, useLocation } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThemeProvider } from "@/lib/theme-context";
import { AuthProvider } from "@/lib/auth-context";
import { CoursesProvider } from "@/lib/courses-context";
import { ContributionsProvider } from "@/lib/contributions-context";
import posthog from "posthog-js";
import { ErrorBoundary } from "@/components/ErrorBoundary";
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
import TutorPage from "./pages/TutorPage";
import TutorSelectPage from "./pages/TutorSelectPage";
import CourseTutorPage from "./pages/CourseTutorPage";
import PastQuestionsPage from "./pages/PastQuestionsPage";
import DeptLandingPage from "./pages/DeptLandingPage";
import IssuesPage from "./pages/IssuesPage";
import NotFound from "./pages/NotFound";
import SubscribePage from "./pages/SubscribePage";
import SessionPage from "./pages/SessionPage";
import ResetPassword from "./pages/ResetPassword";

// ── PostHog SPA page tracker ───────────────────────────────────────────────
// React Router never causes a real page load, so PostHog can't auto-detect
// navigation. This component fires $pageleave + $pageview on every route change.
function PostHogPageTracker() {
  const location = useLocation();
  useEffect(() => {
    // Capture the new page view on every route change
    posthog.capture("$pageview", { $current_url: window.location.href });
  }, [location.pathname, location.search]);
  return null;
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
          {/* Must be inside BrowserRouter so useLocation works */}
          <PostHogPageTracker />
          <AuthProvider>
            <CoursesProvider>
              <ContributionsProvider>
                <Routes>
                  <Route path="/"                         element={<Index />} />
                  <Route path="/browse"                   element={<Browse />} />
                  <Route path="/year/:level"              element={<YearLevel />} />
                  <Route path="/search"                   element={<Search />} />
                  <Route path="/course/:id"               element={<CoursePage />} />
                  <Route path="/course/:id/study-note"    element={<StudyNotePage />} />
                  <Route path="/course/:id/past-questions" element={<PastQuestionsPage />} />
                  <Route path="/course/:id/tutor"         element={<CourseTutorPage />} />
                  <Route path="/contribute"               element={<Contribute />} />
                  <Route path="/leaderboard"              element={<Leaderboard />} />
                  <Route path="/profile"                  element={<Profile />} />
                  <Route path="/login"                    element={<Login />} />
                  <Route path="/signup"                   element={<Signup />} />
                  <Route path="/reset-password"           element={<ResetPassword />} />
                  <Route path="/admin"                    element={<AdminDashboard />} />
                  <Route path="/issues"                   element={<IssuesPage />} />
                  <Route path="/tutor"                    element={<TutorSelectPage />} />
                  <Route path="/tutor/career"             element={<TutorPage />} />
                  <Route path="/dept/:deptId"             element={<DeptLandingPage />} />
                  <Route path="/subscribe"               element={<SubscribePage />} />
                  <Route path="/session"                 element={<SessionPage />} />
                  <Route path="*"                         element={<NotFound />} />
                </Routes>
              </ContributionsProvider>
            </CoursesProvider>
          </AuthProvider>
        </BrowserRouter>
      </TooltipProvider>
    </ThemeProvider>
  </QueryClientProvider>
  </ErrorBoundary>
);

export default App;
