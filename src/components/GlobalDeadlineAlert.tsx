// src/components/GlobalDeadlineAlert.tsx
// Fetches ALL upcoming exam dates within the next 14 days and shows a
// dismissible alert banner on every page. Each alert can be dismissed
// independently for the current session.

import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { X, Clock, AlertTriangle, AlertCircle } from 'lucide-react';
import { useAuth } from "@/lib/auth-context";
import { supabase } from '@/integrations/supabase/client';

interface DeadlineAlert {
  id: string;
  course_id: string;
  course_code: string;
  course_name: string;
  exam_date: string;
  exam_type: string;
  label: string | null;
  days: number;
}

function daysUntil(dateStr: string): number {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const d = new Date(dateStr);
  d.setHours(0, 0, 0, 0);
  return Math.ceil((d.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

function alertStyle(days: number) {
  if (days <= 1)
    return {
      bar: 'bg-red-500/15 border-red-500/40',
      text: 'text-red-400',
      icon: <AlertTriangle className="w-4 h-4 flex-shrink-0 text-red-400" />,
    };
  if (days <= 7)
    return {
      bar: 'bg-yellow-500/10 border-yellow-500/30',
      text: 'text-yellow-400',
      icon: <AlertCircle className="w-4 h-4 flex-shrink-0 text-yellow-400" />,
    };
  return {
    bar: 'bg-primary/10 border-primary/25',
    text: 'text-primary',
    icon: <Clock className="w-4 h-4 flex-shrink-0 text-primary" />,
  };
}

function formatLabel(alert: DeadlineAlert): string {
  const base = alert.label || `${alert.exam_type} exam`;
  if (alert.days === 0) return `🚨 ${alert.course_code} — ${base} is TODAY`;
  if (alert.days === 1) return `⚠️ ${alert.course_code} — ${base} is TOMORROW`;
  return `${alert.course_code} — ${base} in ${alert.days} day${alert.days !== 1 ? 's' : ''}`;
}

function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString('en-NG', {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
  });
}

const DISMISSED_KEY = (id: string) => `deadline_dismissed_${id}`;
const WINDOW_DAYS = 14;

export default function GlobalDeadlineAlert() {
  const { user } = useAuth();
  const [alerts, setAlerts] = useState<DeadlineAlert[]>([]);

  useEffect(() => {
    if (!user) return;
    let mounted = true;
    (async () => {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const cutoff = new Date(today);
      cutoff.setDate(cutoff.getDate() + WINDOW_DAYS);

      // Two separate queries — no join needed
      const [{ data: examRows }, { data: courseRows }] = await Promise.all([
        supabase
          .from('exam_dates')
          .select('id, course_id, exam_date, exam_type, label')
          .gte('exam_date', today.toISOString().split('T')[0])
          .lte('exam_date', cutoff.toISOString().split('T')[0])
          .order('exam_date', { ascending: true }),
        supabase
          .from('courses')
          .select('id, code, title'),
      ]);

      if (!mounted || !examRows) return;

      // Build a course lookup map
      const courseMap: Record<string, { code: string; title: string }> = {};
      (courseRows ?? []).forEach((c: { id: string; code: string; title: string }) => {
        courseMap[c.id] = { code: c.code, title: c.title };
      });

      const visible = examRows
        .map(row => ({
          id: row.id as string,
          course_id: row.course_id as string,
          course_code: courseMap[row.course_id]?.code ?? 'Course',
          course_name: courseMap[row.course_id]?.title ?? '',
          exam_date: row.exam_date as string,
          exam_type: row.exam_type as string,
          label: row.label as string | null,
          days: daysUntil(row.exam_date as string),
        }))
        .filter(a => !sessionStorage.getItem(DISMISSED_KEY(a.id)));

      setAlerts(visible);
    })();
    return () => { mounted = false; };
  }, [user?.id]);

  const dismiss = (id: string) => {
    sessionStorage.setItem(DISMISSED_KEY(id), '1');
    setAlerts(prev => prev.filter(a => a.id !== id));
  };

  if (alerts.length === 0) return null;

  return (
    <div className="flex flex-col gap-0">
      {alerts.map(alert => {
        const style = alertStyle(alert.days);
        return (
          <div
            key={alert.id}
            className={`border-b ${style.bar} px-4 py-2.5 flex items-center gap-3`}
          >
            {style.icon}

            <p className={`flex-1 text-sm font-medium ${style.text} min-w-0`}>
              <span className="mr-1">{formatLabel(alert)}</span>
              <span className="text-muted-foreground font-normal text-xs">
                · {formatDate(alert.exam_date)}
              </span>
            </p>

            <Link
              to={`/course/${alert.course_id}`}
              className={`text-xs font-semibold ${style.text} hover:underline flex-shrink-0 hidden sm:block`}
            >
              Study now →
            </Link>

            <button
              onClick={() => dismiss(alert.id)}
              className="text-muted-foreground hover:text-foreground transition-colors flex-shrink-0 ml-1"
              aria-label="Dismiss"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
