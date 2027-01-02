import type { ReactNode } from "react";
import { Navigate } from "react-router-dom";
import Layout from "@/components/Layout";
import { useAuth } from "@/lib/auth-context";
import { canAccessLecturerWorkspace } from "@/lib/lecturer-access";
import NotFound from "@/pages/NotFound";
export default function LecturerAccessRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <Layout><div className="flex-1 flex items-center justify-center"><div className="flex gap-1"><span className="dot-pulse" /><span className="dot-pulse" /><span className="dot-pulse" /></div></div></Layout>;
  if (!user) return <Navigate to="/login" replace />;
  if (!canAccessLecturerWorkspace(user.tier)) return <NotFound />;
  return <>{children}</>;
}
