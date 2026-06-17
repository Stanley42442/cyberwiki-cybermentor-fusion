// src/pages/NotificationsPage.tsx
import { Link, Navigate } from 'react-router-dom';
import { CheckCircle2, XCircle, AlertTriangle, Bell, CheckCheck } from 'lucide-react';
import Layout from '@/components/Layout';
import { useAuth } from '@/lib/auth-context';
import type { Notification } from '@/lib/placeholder-data';

const TYPE_CONFIG: Record<Notification['type'], { icon: React.ReactNode; color: string; bg: string }> = {
  ai_accepted:       { icon: <CheckCircle2 className="h-4 w-4" />, color: 'text-emerald-400', bg: 'bg-emerald-400/10 border-emerald-400/20' },
  admin_approved:    { icon: <CheckCircle2 className="h-4 w-4" />, color: 'text-emerald-400', bg: 'bg-emerald-400/10 border-emerald-400/20' },
  ai_rejected:       { icon: <XCircle className="h-4 w-4" />,      color: 'text-destructive', bg: 'bg-destructive/10 border-destructive/20' },
  admin_rejected:    { icon: <XCircle className="h-4 w-4" />,      color: 'text-destructive', bg: 'bg-destructive/10 border-destructive/20' },
  relevance_flagged: { icon: <AlertTriangle className="h-4 w-4" />, color: 'text-amber-400',   bg: 'bg-amber-400/10 border-amber-400/20' },
  extraction_failed: { icon: <AlertTriangle className="h-4 w-4" />, color: 'text-amber-400',   bg: 'bg-amber-400/10 border-amber-400/20' },
};

function timeAgo(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

export default function NotificationsPage() {
  const { user, loading, notifications, unreadCount, markNotificationRead } = useAuth();

  if (loading) {
    return (
      <Layout>
        <div className="max-w-2xl mx-auto px-4 py-12">
          <p className="text-sm text-muted-foreground animate-pulse">Loading…</p>
        </div>
      </Layout>
    );
  }

  if (!user) return <Navigate to="/login" replace />;

  const userNotifications = notifications
    .filter(n => n.userId === user.mat_number || n.userId === user.id)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const markAllRead = () => {
    userNotifications.filter(n => !n.read).forEach(n => markNotificationRead(n.id));
  };

  return (
    <Layout>
      <div className="max-w-2xl mx-auto px-4 py-10">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-2.5">
            <Bell className="h-5 w-5 text-foreground" />
            <h1 className="text-xl font-bold text-foreground">Notifications</h1>
            {unreadCount > 0 && (
              <span className="text-xs font-mono px-1.5 py-0.5 rounded-md bg-primary/15 text-primary">
                {unreadCount} new
              </span>
            )}
          </div>
          {unreadCount > 0 && (
            <button
              onClick={markAllRead}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
            >
              <CheckCheck className="h-3.5 w-3.5" /> Mark all as read
            </button>
          )}
        </div>

        {userNotifications.length === 0 ? (
          <div className="card-cyber p-10 text-center">
            <Bell className="h-8 w-8 text-muted-foreground mx-auto mb-3 opacity-50" />
            <p className="text-sm text-muted-foreground">No notifications yet.</p>
            <p className="text-xs text-muted-foreground mt-1">
              You'll see updates here when your contributions are reviewed.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {userNotifications.map(n => {
              const cfg = TYPE_CONFIG[n.type] ?? TYPE_CONFIG.ai_accepted;
              const content = (
                <>
                  <div className={`h-8 w-8 rounded-lg border flex items-center justify-center flex-shrink-0 ${cfg.bg} ${cfg.color}`}>
                    {cfg.icon}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className={`text-sm leading-relaxed ${n.read ? 'text-muted-foreground' : 'text-foreground font-medium'}`}>
                      {n.message}
                    </p>
                    <p className="text-xs text-muted-foreground mt-1">{timeAgo(n.createdAt)}</p>
                  </div>
                  {!n.read && <span className="h-2 w-2 rounded-full bg-primary flex-shrink-0 mt-1.5" />}
                </>
              );
              const className = `w-full text-left p-4 rounded-xl border transition-colors flex items-start gap-3
                    ${n.read ? 'border-border bg-card' : 'border-primary/30 bg-primary/5'}`;

              if (n.contributionId) {
                return (
                  <Link
                    key={n.id}
                    to={`/my-submissions#${n.contributionId}`}
                    onClick={() => !n.read && markNotificationRead(n.id)}
                    className={className}
                  >
                    {content}
                  </Link>
                );
              }
              return (
                <button
                  key={n.id}
                  onClick={() => !n.read && markNotificationRead(n.id)}
                  className={className}
                >
                  {content}
                </button>
              );
            })}
          </div>
        )}

        <p className="text-xs text-muted-foreground mt-8 text-center">
          Something not adding up?{' '}
          <Link to="/issues" className="hover:underline" style={{ color: 'hsl(var(--cyan))' }}>
            Report it on the issues page
          </Link>
        </p>
      </div>
    </Layout>
  );
}
