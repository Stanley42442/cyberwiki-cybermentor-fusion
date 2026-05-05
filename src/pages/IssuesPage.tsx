import { useState, useEffect, useMemo } from 'react';
import { Search, Filter, CheckCircle2, Clock, AlertCircle, ChevronDown, ChevronUp, Shield } from 'lucide-react';
import Layout from '@/components/Layout';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/lib/auth-context';
import { log } from '@/lib/logger';
import { motion, AnimatePresence } from 'framer-motion';

interface FeedbackItem {
  id: string;
  category: string;
  title: string;
  description: string;
  status: string;
  upvotes: number;
  created_at: string;
  resolved_at: string | null;
  group_key: string | null;
  page_url?: string;
}

interface GroupedIssue {
  key: string;
  category: string;
  title: string;
  description: string;
  status: string;
  count: number;
  latestDate: string;
  resolvedAt: string | null;
  items: FeedbackItem[];
}

const STATUS_CONFIG: Record<string, { label: string; icon: React.ReactNode; color: string; bg: string }> = {
  open: { label: 'Open', icon: <AlertCircle className="h-3.5 w-3.5" />, color: 'text-amber-400', bg: 'bg-amber-400/10 border-amber-400/20' },
  acknowledged: { label: 'Acknowledged', icon: <Clock className="h-3.5 w-3.5" />, color: 'text-blue-400', bg: 'bg-blue-400/10 border-blue-400/20' },
  fixed: { label: 'Fixed', icon: <CheckCircle2 className="h-3.5 w-3.5" />, color: 'text-emerald-400', bg: 'bg-emerald-400/10 border-emerald-400/20' },
};

const CATEGORY_LABELS: Record<string, string> = {
  bug: '🐛 Bug',
  feature: '💡 Feature',
  ui: '🎨 UI/UX',
  performance: '⚡ Performance',
  content: '📝 Content',
  other: '📌 Other',
};

const IssuesPage = () => {
  const { user } = useAuth();
  const isAdmin = user?.tier === 'admin';
  const [feedback, setFeedback] = useState<FeedbackItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [filterCategory, setFilterCategory] = useState<string>('all');
  const [expandedGroup, setExpandedGroup] = useState<string | null>(null);

  useEffect(() => {
    fetchFeedback();
  }, []);

  const fetchFeedback = async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('feedback')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) {
        log.error('IssuesPage', 'Failed to fetch feedback', { error: error.message });
        return;
      }
      setFeedback((data as FeedbackItem[]) || []);
    } catch (err) {
      log.error('IssuesPage', 'Unexpected error', { error: String(err) });
    } finally {
      setLoading(false);
    }
  };

  // Group similar issues by group_key
  const groupedIssues = useMemo((): GroupedIssue[] => {
    const groups = new Map<string, GroupedIssue>();

    for (const item of feedback) {
      const key = item.group_key || item.id;
      if (groups.has(key)) {
        const g = groups.get(key)!;
        g.count++;
        g.items.push(item);
        if (item.created_at > g.latestDate) g.latestDate = item.created_at;
        // Keep the highest-priority status (fixed > acknowledged > open)
        const statusPriority = { fixed: 3, acknowledged: 2, open: 1 };
        if ((statusPriority[item.status as keyof typeof statusPriority] || 0) > (statusPriority[g.status as keyof typeof statusPriority] || 0)) {
          g.status = item.status;
          g.resolvedAt = item.resolved_at;
        }
      } else {
        groups.set(key, {
          key,
          category: item.category,
          title: item.title,
          description: item.description,
          status: item.status,
          count: 1,
          latestDate: item.created_at,
          resolvedAt: item.resolved_at,
          items: [item],
        });
      }
    }

    return Array.from(groups.values());
  }, [feedback]);

  // Filter
  const filteredGroups = useMemo(() => {
    return groupedIssues.filter(g => {
      if (filterStatus !== 'all' && g.status !== filterStatus) return false;
      if (filterCategory !== 'all' && g.category !== filterCategory) return false;
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        return g.title.toLowerCase().includes(q) || g.description.toLowerCase().includes(q);
      }
      return true;
    });
  }, [groupedIssues, filterStatus, filterCategory, searchQuery]);

  const handleMarkFixed = async (groupKey: string) => {
    try {
      const group = groupedIssues.find(g => g.key === groupKey);
      if (!group) return;

      const ids = group.items.map(i => i.id);
      const { error } = await supabase
        .from('feedback')
        .update({ status: 'fixed', resolved_at: new Date().toISOString() })
        .in('id', ids);

      if (error) {
        log.error('IssuesPage', 'Failed to mark as fixed', { error: error.message });
        return;
      }

      log.info('IssuesPage', 'Marked issue group as fixed', { groupKey, count: ids.length });
      fetchFeedback();
    } catch (err) {
      log.error('IssuesPage', 'Unexpected error marking fixed', { error: String(err) });
    }
  };

  const handleMarkAcknowledged = async (groupKey: string) => {
    try {
      const group = groupedIssues.find(g => g.key === groupKey);
      if (!group) return;

      const ids = group.items.map(i => i.id);
      const { error } = await supabase
        .from('feedback')
        .update({ status: 'acknowledged' })
        .in('id', ids);

      if (error) {
        log.error('IssuesPage', 'Failed to acknowledge', { error: error.message });
        return;
      }

      log.info('IssuesPage', 'Acknowledged issue group', { groupKey });
      fetchFeedback();
    } catch (err) {
      log.error('IssuesPage', 'Unexpected error acknowledging', { error: String(err) });
    }
  };

  const stats = useMemo(() => ({
    total: groupedIssues.length,
    open: groupedIssues.filter(g => g.status === 'open').length,
    acknowledged: groupedIssues.filter(g => g.status === 'acknowledged').length,
    fixed: groupedIssues.filter(g => g.status === 'fixed').length,
  }), [groupedIssues]);

  return (
    <Layout>
      <div className="container mx-auto px-4 py-10 max-w-4xl">
        {/* Header */}
        <div className="text-center mb-8">
          <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full border border-border bg-card font-mono text-xs text-muted-foreground mb-4">
            <Shield className="h-3.5 w-3.5 text-primary" /> Public Issue Tracker
          </div>
          <h1 className="text-3xl md:text-4xl font-bold text-foreground mb-2">
            Known Issues & <span className="text-gradient-cyan text-glow-cyan">Feedback</span>
          </h1>
          <p className="text-muted-foreground text-sm max-w-lg mx-auto">
            Track reported issues, feature requests, and bug fixes. Similar reports are automatically grouped together.
          </p>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-4 gap-3 mb-8">
          {[
            { label: 'Total', count: stats.total, color: 'text-foreground' },
            { label: 'Open', count: stats.open, color: 'text-amber-400' },
            { label: 'In Progress', count: stats.acknowledged, color: 'text-blue-400' },
            { label: 'Fixed', count: stats.fixed, color: 'text-emerald-400' },
          ].map(s => (
            <div key={s.label} className="card-cyber p-3 text-center">
              <div className={`text-xl font-bold ${s.color}`}>{s.count}</div>
              <div className="text-xs text-muted-foreground">{s.label}</div>
            </div>
          ))}
        </div>

        {/* Filters */}
        <div className="flex flex-col sm:flex-row gap-3 mb-6">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search issues..."
              className="w-full pl-9 pr-4 py-2.5 rounded-xl bg-card border border-border text-foreground text-sm placeholder:text-muted-foreground/50 focus:ring-1 focus:ring-primary focus:border-primary outline-none transition-colors"
              id="issues-search"
            />
          </div>
          <div className="flex gap-2">
            <select
              value={filterStatus}
              onChange={e => setFilterStatus(e.target.value)}
              className="px-3 py-2.5 rounded-xl bg-card border border-border text-foreground text-sm focus:ring-1 focus:ring-primary outline-none"
              id="issues-filter-status"
            >
              <option value="all">All Status</option>
              <option value="open">Open</option>
              <option value="acknowledged">Acknowledged</option>
              <option value="fixed">Fixed</option>
            </select>
            <select
              value={filterCategory}
              onChange={e => setFilterCategory(e.target.value)}
              className="px-3 py-2.5 rounded-xl bg-card border border-border text-foreground text-sm focus:ring-1 focus:ring-primary outline-none"
              id="issues-filter-category"
            >
              <option value="all">All Categories</option>
              {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
          </div>
        </div>

        {/* Issue List */}
        {loading ? (
          <div className="text-center py-16 text-muted-foreground text-sm">Loading issues...</div>
        ) : filteredGroups.length === 0 ? (
          <div className="card-cyber p-10 text-center">
            <Filter className="h-8 w-8 text-muted-foreground mx-auto mb-3" />
            <p className="font-semibold text-foreground text-sm">No issues found</p>
            <p className="text-xs text-muted-foreground mt-1">
              {searchQuery || filterStatus !== 'all' || filterCategory !== 'all'
                ? 'Try adjusting your filters'
                : 'No one has reported any issues yet. Use the feedback button to report one!'
              }
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredGroups.map((group, i) => {
              const statusCfg = STATUS_CONFIG[group.status] || STATUS_CONFIG.open;
              const isExpanded = expandedGroup === group.key;

              return (
                <motion.div
                  key={group.key}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: i * 0.03 }}
                  className="card-cyber overflow-hidden"
                >
                  {/* Main row */}
                  <div
                    className="flex items-start gap-3 p-4 cursor-pointer hover:bg-secondary/20 transition-colors"
                    onClick={() => setExpandedGroup(isExpanded ? null : group.key)}
                  >
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium border ${statusCfg.bg} ${statusCfg.color}`}>
                          {statusCfg.icon} {statusCfg.label}
                        </span>
                        <span className="text-xs text-muted-foreground font-mono">
                          {CATEGORY_LABELS[group.category] || group.category}
                        </span>
                        {group.count > 1 && (
                          <span className="text-xs text-primary font-mono px-1.5 py-0.5 rounded bg-primary/10 border border-primary/20">
                            {group.count} reports
                          </span>
                        )}
                      </div>
                      <h3 className="font-semibold text-foreground text-sm truncate">{group.title}</h3>
                      <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">{group.description}</p>
                      <div className="flex items-center gap-3 mt-2 text-xs text-muted-foreground">
                        <span>Reported {new Date(group.latestDate).toLocaleDateString()}</span>
                        {group.resolvedAt && (
                          <span className="text-emerald-400">
                            Fixed {new Date(group.resolvedAt).toLocaleDateString()}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-shrink-0">
                      {isExpanded ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
                    </div>
                  </div>

                  {/* Expanded details */}
                  <AnimatePresence>
                    {isExpanded && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.2 }}
                        className="overflow-hidden"
                      >
                        <div className="px-4 pb-4 border-t border-border pt-3">
                          {/* Admin actions */}
                          {isAdmin && group.status !== 'fixed' && (
                            <div className="flex items-center gap-2 mb-3">
                              {group.status === 'open' && (
                                <button
                                  onClick={(e) => { e.stopPropagation(); handleMarkAcknowledged(group.key); }}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-500/10 border border-blue-500/20 text-blue-400 text-xs font-medium hover:bg-blue-500/20 transition-colors"
                                >
                                  <Clock className="h-3.5 w-3.5" /> Acknowledge
                                </button>
                              )}
                              <button
                                onClick={(e) => { e.stopPropagation(); handleMarkFixed(group.key); }}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs font-medium hover:bg-emerald-500/20 transition-colors"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" /> Mark as Fixed
                              </button>
                            </div>
                          )}

                          {/* All reports in this group */}
                          {group.items.length > 1 && (
                            <div className="space-y-2">
                              <p className="text-xs font-medium text-muted-foreground">All reports in this group:</p>
                              {group.items.map(item => (
                                <div key={item.id} className="rounded-lg bg-secondary/30 border border-border p-3">
                                  <div className="flex items-center justify-between mb-1">
                                    <span className="text-xs font-medium text-foreground">{item.title}</span>
                                    <span className="text-[10px] text-muted-foreground">{new Date(item.created_at).toLocaleDateString()}</span>
                                  </div>
                                  <p className="text-xs text-muted-foreground">{item.description}</p>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </motion.div>
              );
            })}
          </div>
        )}
      </div>
    </Layout>
  );
};

export default IssuesPage;
