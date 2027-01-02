import Layout from "@/components/Layout";
import { useAuth } from "@/lib/auth-context";
export default function LecturerDashboard() {
  const { user } = useAuth();
  return <Layout><main className="flex-1 w-full max-w-4xl mx-auto px-4 py-10"><div className="card-cyber p-6 sm:p-8">
    <p className="text-xs uppercase tracking-widest text-primary font-semibold mb-2">Lecturer workspace</p>
    <h1 className="text-2xl font-bold text-foreground">Welcome, {user?.display_name ?? "Lecturer"}</h1>
    <p className="text-sm text-muted-foreground mt-2">Your lecturer access is active. Course selection and teaching-material tools are being added in the next phase.</p>
  </div></main></Layout>;
}
