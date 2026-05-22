import { useState, useEffect } from 'react';
import { Download, AlertCircle, RefreshCw } from 'lucide-react';
import { log, type LogEntry } from '@/lib/logger';
import { toast } from 'sonner';

const LEVEL_COLORS: Record<string, string> = {
  error: 'text-red-400', warn: 'text-orange-400',
  network: 'text-blue-400', info: 'text-primary', debug: 'text-muted-foreground',
};

const LogViewerPanel = () => {
  const [logEntries, setLogEntries] = useState<LogEntry[]>(() => [...log.entries]);
  const [logFilter, setLogFilter] = useState('all');
  const [logSearch, setLogSearch] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (!autoRefresh) return;
    const t = setInterval(() => setLogEntries([...log.entries]), 2000);
    return () => clearInterval(t);
  }, [autoRefresh]);

  const filteredLog = logEntries.filter(e => {
    const matchLevel = logFilter === 'all' || e.level === logFilter;
    const matchSearch = !logSearch || e.msg.toLowerCase().includes(logSearch.toLowerCase()) || e.module.toLowerCase().includes(logSearch.toLowerCase());
    return matchLevel && matchSearch;
  }).slice().reverse();

  const errorCount = logEntries.filter(e => e.level === 'error').length;
  const networkErrors = logEntries.filter(e => e.level === 'error' && e.module === 'network').length;
  const warnCount = logEntries.filter(e => e.level === 'warn').length;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: 'Total Entries', value: logEntries.length, color: 'text-foreground' },
          { label: 'Errors', value: errorCount, color: errorCount > 0 ? 'text-destructive' : 'text-foreground' },
          { label: 'Network Errs', value: networkErrors, color: networkErrors > 0 ? 'text-orange-400' : 'text-foreground' },
          { label: 'Warnings', value: warnCount, color: warnCount > 0 ? 'text-yellow-400' : 'text-foreground' },
        ].map(s => (
          <div key={s.label} className="card-cyber p-3 text-center">
            <p className={`text-xl font-bold font-mono ${s.color}`}>{s.value}</p>
            <p className="text-xs text-muted-foreground">{s.label}</p>
          </div>
        ))}
      </div>
      
      <div className="flex flex-wrap gap-2 items-center">
        <input value={logSearch} onChange={e => setLogSearch(e.target.value)} placeholder="Search logs..." className="flex-1 min-w-[160px] px-3 py-2 rounded-lg bg-background border border-border text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary" />
        <select value={logFilter} onChange={e => setLogFilter(e.target.value)} className="px-3 py-2 rounded-lg bg-background border border-border text-sm text-foreground">
          <option value="all">All levels</option>
          <option value="error">Errors only</option>
          <option value="warn">Warnings only</option>
          <option value="network">Network only</option>
        </select>
        <button onClick={() => { setRefreshing(true); setLogEntries([...log.entries]); setTimeout(() => setRefreshing(false), 600); }} title="Manual Refresh" disabled={refreshing} className="p-2 rounded-lg border border-border text-muted-foreground hover:text-primary transition-colors min-h-[40px] disabled:opacity-60"><RefreshCw className={`h-4 w-4 transition-transform ${refreshing ? 'animate-spin' : ''}`} /></button>
        <button onClick={() => { log.clear(); setLogEntries([]); toast.success('Log cleared'); }} className="px-3 py-2 rounded-lg border border-border text-xs text-muted-foreground hover:text-foreground min-h-[40px]">Clear</button>
        <button onClick={() => log.download()} className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium min-h-[40px]"><Download className="h-4 w-4" /> Download</button>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
          <input type="checkbox" checked={autoRefresh} onChange={e => setAutoRefresh(e.target.checked)} className="accent-primary" /> Auto-refresh
        </label>
      </div>
      
      <div className="card-cyber overflow-hidden">
        <div className="bg-black/40 border-b border-border px-4 py-2 font-mono text-xs text-muted-foreground flex justify-between min-w-0">
          <span>DIAGNOSTIC LOG — newest first</span><span>{filteredLog.length} entries</span>
        </div>
        <div className="overflow-x-auto overflow-y-auto max-h-[500px] font-mono text-xs">
          {filteredLog.length === 0 ? <div className="p-8 text-center text-muted-foreground">No entries match filter.</div>
            : filteredLog.map((e, i) => (
              <div key={i} className={`flex gap-3 px-4 py-1.5 border-b border-border/50 hover:bg-secondary/30 min-w-[560px] ${e.level === 'error' ? 'bg-destructive/5' : e.level === 'warn' ? 'bg-orange-500/5' : ''}`}>
                <span className="text-muted-foreground flex-shrink-0 w-[86px]">{e.ts.slice(11, 23)}</span>
                <span className={`flex-shrink-0 w-16 font-bold ${LEVEL_COLORS[e.level] ?? 'text-foreground'}`}>{e.level.toUpperCase()}</span>
                <span className="text-primary/70 flex-shrink-0 w-20 truncate">[{e.module}]</span>
                <span className="text-foreground/80 flex-1 break-all">{e.msg}{e.data && <span className="text-muted-foreground ml-2">{JSON.stringify(e.data)}</span>}</span>
              </div>
            ))}
        </div>
      </div>
      
      {errorCount > 0 && (
        <div className="flex items-start gap-3 p-4 rounded-xl border border-destructive/30 bg-destructive/5">
          <AlertCircle className="h-4 w-4 text-destructive flex-shrink-0 mt-0.5" />
          <p className="text-sm text-foreground"><strong className="text-destructive">{errorCount} error{errorCount > 1 ? 's' : ''} detected.</strong> Download the log and share it for diagnosis.</p>
        </div>
      )}
    </div>
  );
};

export default LogViewerPanel;
