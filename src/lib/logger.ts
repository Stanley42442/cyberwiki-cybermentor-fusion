// src/lib/logger.ts
// Enterprise-grade structured logger — captures network, console, DOM, navigation,
// performance, and JS errors automatically.
// Features: correlation IDs, session tracking, breadcrumbs, buffered remote flush,
// performance timers, configurable log levels, multiple export formats.
// Safe against: Vite HMR double-install, console recursion, startup crashes.

export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal' | 'network';

const LOG_LEVEL_PRIORITY: Record<string, number> = {
  trace: 0, debug: 1, info: 2, warn: 3, error: 4, fatal: 5, network: 2,
};

export interface LogEntry {
  id: string;                          // unique entry ID
  ts: string;                          // ISO timestamp
  level: LogLevel;
  module: string;
  msg: string;
  data?: Record<string, unknown>;
  correlationId?: string;              // links related operations
  sessionId: string;                   // browser session ID
  userId?: string;                     // user context
  url?: string;                        // page URL at time of log
  userAgent?: string;
  duration?: number;                   // for timed operations (ms)
  breadcrumbIndex?: number;            // for breadcrumb trail
}

export interface Breadcrumb {
  ts: string;
  type: 'navigation' | 'click' | 'network' | 'console' | 'error' | 'custom';
  message: string;
  data?: Record<string, unknown>;
}

export interface PerformanceSnapshot {
  ts: string;
  heapUsed?: number;
  heapTotal?: number;
  heapLimit?: number;
  domNodes?: number;
  timing?: Record<string, number>;
}

// ── Config ──────────────────────────────────────────────────
interface LoggerConfig {
  maxEntries: number;
  maxBreadcrumbs: number;
  minLevel: LogLevel;
  storageKey: string;
  sessionKey: string;
  enableConsoleInterception: boolean;
  enableNetworkInterception: boolean;
  enableNavigationTracking: boolean;
  enableDomClickTracking: boolean;
  enablePerformanceSnapshots: boolean;
  performanceSnapshotInterval: number; // ms
  remoteFlushUrl?: string;
  remoteFlushInterval: number;         // ms
  remoteFlushBatchSize: number;
}

const DEFAULT_CONFIG: LoggerConfig = {
  maxEntries: 2000,
  maxBreadcrumbs: 50,
  minLevel: 'debug',
  storageKey: 'cyberwiki-logs',
  sessionKey: 'cyberwiki-session',
  enableConsoleInterception: true,
  enableNetworkInterception: true,
  enableNavigationTracking: true,
  enableDomClickTracking: true,
  enablePerformanceSnapshots: true,
  performanceSnapshotInterval: 60_000,
  remoteFlushUrl: "https://edksbqtouccmbvlrtnsw.supabase.co/functions/v1/ingest-logs",
  remoteFlushInterval: 30_000,
  remoteFlushBatchSize: 50,
};
const isBrowser = typeof window !== 'undefined';
const IS_DEV = isBrowser && (
  window.location.hostname === 'localhost' ||
  window.location.hostname === '127.0.0.1'
);

function generateId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function getSessionId(): string {
  if (!isBrowser) return 'server';
  try {
    let sid = sessionStorage.getItem('cyberwiki-session-id');
    if (!sid) {
      sid = generateId();
      sessionStorage.setItem('cyberwiki-session-id', sid);
    }
    return sid;
  } catch { return generateId(); }
}

function safeStringify(obj: unknown, maxLen = 600): string {
  try {
    if (obj instanceof Error) return `${obj.name}: ${obj.message}`;
    if (typeof obj === 'string') return obj.slice(0, maxLen);
    return JSON.stringify(obj)?.slice(0, maxLen) ?? String(obj);
  } catch { return String(obj); }
}

// Real console methods, captured once before any patching
const _origLog   = isBrowser ? console.log.bind(console)   : () => {};
const _origWarn  = isBrowser ? console.warn.bind(console)  : () => {};
const _origError = isBrowser ? console.error.bind(console) : () => {};
const _origDebug = isBrowser ? console.debug.bind(console) : () => {};

// ── Logger Class ────────────────────────────────────────────
class Logger {
  private buffer: LogEntry[] = [];
  private breadcrumbs: Breadcrumb[] = [];
  private perfSnapshots: PerformanceSnapshot[] = [];
  private timers = new Map<string, { start: number; correlationId?: string }>();
  private writing = false;
  private config: LoggerConfig;
  private sessionId: string;
  private userId?: string;
  private pageViews = 0;
  private sessionStart: number;
  private remotePending: LogEntry[] = [];
  private remoteFlushTimer?: ReturnType<typeof setInterval>;
  private perfSnapshotTimer?: ReturnType<typeof setInterval>;
  private activeCorrelationId?: string;

  constructor(config?: Partial<LoggerConfig>) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.sessionId = getSessionId();
    this.sessionStart = Date.now();

    // Restore from localStorage
    try {
      const saved = localStorage.getItem(this.config.storageKey);
      if (saved) this.buffer = (JSON.parse(saved) as LogEntry[]).slice(-this.config.maxEntries);
    } catch { /**/ }

    if (isBrowser) {
      setTimeout(() => this.installInterceptors(), 50);

      // Remote flush
      if (this.config.remoteFlushUrl) {
        this.remoteFlushTimer = setInterval(() => this.flushRemote(), this.config.remoteFlushInterval);
      }

      // Performance snapshots
      if (this.config.enablePerformanceSnapshots) {
        this.perfSnapshotTimer = setInterval(() => this.capturePerformanceSnapshot(), this.config.performanceSnapshotInterval);
        // Initial snapshot after page load
        setTimeout(() => this.capturePerformanceSnapshot(), 3000);
      }
    }
  }

  // ── Core Write ────────────────────────────────────────────
  private write(level: LogLevel, module: string, msg: string, data?: Record<string, unknown>) {
    if (this.writing) return;
    if (LOG_LEVEL_PRIORITY[level] < LOG_LEVEL_PRIORITY[this.config.minLevel] && level !== 'network') return;

    this.writing = true;
    try {
      const entry: LogEntry = {
        id: generateId(),
        ts: new Date().toISOString(),
        level,
        module,
        msg,
        data,
        correlationId: this.activeCorrelationId,
        sessionId: this.sessionId,
        userId: this.userId,
        url: isBrowser ? window.location.pathname : undefined,
        userAgent: isBrowser ? navigator.userAgent : undefined,
      };

      // Ring buffer
      this.buffer.push(entry);
      if (this.buffer.length > this.config.maxEntries) {
        this.buffer = this.buffer.slice(-this.config.maxEntries);
      }

      // Persist
      try { localStorage.setItem(this.config.storageKey, JSON.stringify(this.buffer)); } catch { /**/ }

      // Queue for remote flush — exclude noise levels (network, debug, trace)
      // to prevent: (a) routine API polls flooding the queue, and
      // (b) flushRemote's own fetch call self-logging → perpetual flush loop.
      const REMOTE_LEVELS = new Set(['info', 'warn', 'error', 'fatal']);
      if (this.config.remoteFlushUrl && REMOTE_LEVELS.has(level)) {
        this.remotePending.push(entry);
      }

      // Console output
      if (IS_DEV || level === 'error' || level === 'fatal' || level === 'warn') {
        const prefix = `[${entry.ts.slice(11, 23)}] [${level.toUpperCase().padEnd(7)}] [${module}]`;
        const corrId = entry.correlationId ? ` [cid:${entry.correlationId}]` : '';
        const dur = entry.duration !== undefined ? ` (${entry.duration}ms)` : '';
        if (level === 'error' || level === 'fatal') _origError(prefix + corrId + dur, msg, data ?? '');
        else if (level === 'warn') _origWarn(prefix + corrId + dur, msg, data ?? '');
        else if (IS_DEV) _origLog(prefix + corrId + dur, msg, data ?? '');
      }

      // Add breadcrumb for errors
      if (level === 'error' || level === 'fatal') {
        this.addBreadcrumb('error', `[${module}] ${msg}`, data);
      }
    } finally {
      this.writing = false;
    }
  }

  // ── Public API ────────────────────────────────────────────
  trace = (m: string, msg: string, d?: Record<string, unknown>) => this.write('trace', m, msg, d);
  debug = (m: string, msg: string, d?: Record<string, unknown>) => this.write('debug', m, msg, d);
  info  = (m: string, msg: string, d?: Record<string, unknown>) => this.write('info',  m, msg, d);
  warn  = (m: string, msg: string, d?: Record<string, unknown>) => this.write('warn',  m, msg, d);
  error = (m: string, msg: string, d?: Record<string, unknown>) => this.write('error', m, msg, d);
  fatal = (m: string, msg: string, d?: Record<string, unknown>) => this.write('fatal', m, msg, d);

  // ── Correlation IDs ───────────────────────────────────────
  /** Start a correlated operation — all logs within the callback share the same correlation ID */
  withCorrelation<T>(name: string, fn: () => T): T {
    const prev = this.activeCorrelationId;
    this.activeCorrelationId = `${name}:${generateId()}`;
    try {
      return fn();
    } finally {
      this.activeCorrelationId = prev;
    }
  }

  async withCorrelationAsync<T>(name: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.activeCorrelationId;
    this.activeCorrelationId = `${name}:${generateId()}`;
    try {
      return await fn();
    } finally {
      this.activeCorrelationId = prev;
    }
  }

  setCorrelationId(id: string) { this.activeCorrelationId = id; }
  clearCorrelationId() { this.activeCorrelationId = undefined; }

  // ── User Context ──────────────────────────────────────────
  setUser(userId: string) {
    this.userId = userId;
    this.info('logger', 'User context set', { userId });
  }

  clearUser() {
    this.userId = undefined;
  }

  // ── Performance Timers ────────────────────────────────────
  startTimer(label: string, correlationId?: string): void {
    this.timers.set(label, { start: performance.now(), correlationId });
    this.trace('perf', `Timer started: ${label}`);
  }

  endTimer(label: string, module = 'perf'): number | undefined {
    const timer = this.timers.get(label);
    if (!timer) {
      this.warn('perf', `Timer "${label}" not found`);
      return undefined;
    }
    const duration = Math.round(performance.now() - timer.start);
    this.timers.delete(label);

    const prevCorr = this.activeCorrelationId;
    if (timer.correlationId) this.activeCorrelationId = timer.correlationId;

    const entry: LogEntry = {
      id: generateId(),
      ts: new Date().toISOString(),
      level: 'info',
      module,
      msg: `Timer completed: ${label}`,
      duration,
      correlationId: this.activeCorrelationId,
      sessionId: this.sessionId,
      userId: this.userId,
      url: isBrowser ? window.location.pathname : undefined,
    };
    this.buffer.push(entry);
    if (this.buffer.length > this.config.maxEntries) this.buffer = this.buffer.slice(-this.config.maxEntries);
    try { localStorage.setItem(this.config.storageKey, JSON.stringify(this.buffer)); } catch { /**/ }

    if (IS_DEV) {
      _origLog(`[PERF] ${label}: ${duration}ms`);
    }

    this.activeCorrelationId = prevCorr;
    return duration;
  }

  // ── Breadcrumbs ───────────────────────────────────────────
  addBreadcrumb(type: Breadcrumb['type'], message: string, data?: Record<string, unknown>) {
    this.breadcrumbs.push({
      ts: new Date().toISOString(),
      type,
      message: message.slice(0, 200),
      data,
    });
    if (this.breadcrumbs.length > this.config.maxBreadcrumbs) {
      this.breadcrumbs = this.breadcrumbs.slice(-this.config.maxBreadcrumbs);
    }
  }

  getBreadcrumbs(): Breadcrumb[] { return [...this.breadcrumbs]; }

  // ── Performance Snapshots ─────────────────────────────────
  capturePerformanceSnapshot(): PerformanceSnapshot {
    const snap: PerformanceSnapshot = { ts: new Date().toISOString() };

    try {
      const mem = (performance as unknown as { memory?: { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
      if (mem) {
        snap.heapUsed = Math.round(mem.usedJSHeapSize / 1024 / 1024);
        snap.heapTotal = Math.round(mem.totalJSHeapSize / 1024 / 1024);
        snap.heapLimit = Math.round(mem.jsHeapSizeLimit / 1024 / 1024);
      }
    } catch { /**/ }

    try {
      snap.domNodes = document.querySelectorAll('*').length;
    } catch { /**/ }

    try {
      const navTiming = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
      if (navTiming) {
        snap.timing = {
          domContentLoaded: Math.round(navTiming.domContentLoadedEventEnd),
          loadComplete: Math.round(navTiming.loadEventEnd),
          dns: Math.round(navTiming.domainLookupEnd - navTiming.domainLookupStart),
          tcp: Math.round(navTiming.connectEnd - navTiming.connectStart),
          ttfb: Math.round(navTiming.responseStart - navTiming.requestStart),
        };
      }
    } catch { /**/ }

    this.perfSnapshots.push(snap);
    if (this.perfSnapshots.length > 60) this.perfSnapshots = this.perfSnapshots.slice(-60);

    return snap;
  }

  getPerformanceSnapshots(): PerformanceSnapshot[] { return [...this.perfSnapshots]; }

  // ── Interceptors ──────────────────────────────────────────
  private installInterceptors() {
    const w = window as unknown as Record<string, unknown>;
    if (w.__loggerInstalled) return;
    w.__loggerInstalled = true;

    // 1. Fetch interception
    if (this.config.enableNetworkInterception) {
      try {
        const origFetch = window.fetch.bind(window);
        (window as unknown as Record<string, unknown>).__origFetch = origFetch;
        const self = this;
        window.fetch = async function (...args: Parameters<typeof fetch>) {
          const input = args[0];
          const init = args[1];
          const rawUrl = typeof input === 'string' ? input
            : input instanceof URL ? input.href
            : (input as Request).url ?? '?';
          const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
          const start = Date.now();

          let safeUrl = rawUrl;
          try {
            const u = new URL(rawUrl, window.location.href);
            ['key', 'apikey', 'api_key', 'access_token', 'token', 'secret'].forEach(k => u.searchParams.delete(k));
            safeUrl = u.toString();
          } catch { /**/ }

          self.addBreadcrumb('network', `${method} ${safeUrl}`);

          try {
            const res = await origFetch(...args);
            const duration = Date.now() - start;
            // 2xx → 'network' (normal), 4xx → 'warn' (expected client errors),
            // 5xx → 'error' (real server problems). Never treat 4xx as errors.
            const level = res.ok ? 'network' : res.status >= 500 ? 'error' : 'warn';
            self.write(level, 'network',
              `${method} ${res.status} ${safeUrl}`,
              { status: res.status, ok: res.ok, ms: duration, statusText: res.statusText });
            return res;
          } catch (e) {
            const duration = Date.now() - start;
            self.write('error', 'network', `${method} FAILED ${safeUrl}`,
              { error: String(e), ms: duration });
            throw e;
          }
        };
      } catch { /**/ }
    }

    // 2. Console.error interception
    if (this.config.enableConsoleInterception) {
      try {
        const self = this;
        console.error = (...args: unknown[]) => {
          if (!self.writing) {
            const msg = args.map(a => safeStringify(a)).join(' ');
            self.write('error', 'console', msg.slice(0, 600));
          }
          _origError(...args);
        };
      } catch { /**/ }

      // 3. Console.warn interception
      try {
        const self = this;
        const skipPhrases = ['React Router Future Flag', 'v7_startTransition', 'v7_relativeSplatPath', 'No sources are declared', 'DevTools'];
        console.warn = (...args: unknown[]) => {
          if (!self.writing) {
            const msg = args.map(a => safeStringify(a)).join(' ');
            const isNoise = skipPhrases.some(p => msg.includes(p));
            if (!isNoise) self.write('warn', 'console', msg.slice(0, 600));
          }
          _origWarn(...args);
        };
      } catch { /**/ }

      // 4. Console.debug interception
      try {
        const self = this;
        console.debug = (...args: unknown[]) => {
          if (!self.writing) {
            const msg = args.map(a => safeStringify(a)).join(' ');
            self.write('debug', 'console', msg.slice(0, 600));
          }
          _origDebug(...args);
        };
      } catch { /**/ }
    }

    // 5. Uncaught JS errors
    try {
      window.addEventListener('error', (e) => {
        this.write('error', 'window', e.message ?? 'Unknown JS error', {
          file: e.filename, line: e.lineno, col: e.colno,
          stack: e.error?.stack?.slice(0, 600),
        });
        this.addBreadcrumb('error', `Uncaught: ${e.message}`, { file: e.filename, line: e.lineno });
      });
    } catch { /**/ }

    // 6. Unhandled promise rejections
    try {
      window.addEventListener('unhandledrejection', (e) => {
        const msg = String(e.reason?.message ?? e.reason ?? 'Unhandled rejection');
        this.write('error', 'promise', msg, {
          stack: e.reason?.stack?.slice(0, 600),
        });
        this.addBreadcrumb('error', `Unhandled rejection: ${msg}`);
      });
    } catch { /**/ }

    // 7. Navigation tracking (route changes)
    if (this.config.enableNavigationTracking) {
      try {
        // History API interception
        const origPushState = history.pushState.bind(history);
        const origReplaceState = history.replaceState.bind(history);
        const self = this;

        history.pushState = function (...args: Parameters<typeof history.pushState>) {
          origPushState(...args);
          self.pageViews++;
          const url = window.location.pathname;
          self.write('info', 'navigation', `Navigate: ${url}`, { pageViews: self.pageViews });
          self.addBreadcrumb('navigation', `Navigate: ${url}`);
        };

        history.replaceState = function (...args: Parameters<typeof history.replaceState>) {
          origReplaceState(...args);
          const url = window.location.pathname;
          self.write('debug', 'navigation', `Replace: ${url}`);
          self.addBreadcrumb('navigation', `Replace: ${url}`);
        };

        window.addEventListener('popstate', () => {
          const url = window.location.pathname;
          this.write('info', 'navigation', `Back/Forward: ${url}`);
          this.addBreadcrumb('navigation', `Back/Forward: ${url}`);
        });
      } catch { /**/ }
    }

    // 8. DOM click tracking (interactive elements only)
    if (this.config.enableDomClickTracking) {
      try {
        document.addEventListener('click', (e) => {
          const target = e.target as HTMLElement;
          if (!target) return;
          const tag = target.tagName?.toLowerCase();
          const interactiveTags = ['button', 'a', 'input', 'select', 'textarea'];
          const isInteractive = interactiveTags.includes(tag) ||
            target.closest('button, a, [role="button"], [onclick]');
          if (!isInteractive) return;

          const id = target.id ? `#${target.id}` : '';
          const cls = target.className && typeof target.className === 'string'
            ? `.${target.className.split(' ').slice(0, 2).join('.')}` : '';
          const text = target.textContent?.trim().slice(0, 30) || '';
          const label = `${tag}${id}${cls}${text ? ` "${text}"` : ''}`;

          this.addBreadcrumb('click', label);
          this.trace('dom', `Click: ${label}`);
        }, { passive: true, capture: true });
      } catch { /**/ }
    }

    // 9. Visibility change tracking
    try {
      document.addEventListener('visibilitychange', () => {
        const state = document.visibilityState;
        this.write('debug', 'visibility', `Page ${state}`, {
          sessionDuration: Math.round((Date.now() - this.sessionStart) / 1000),
        });
      });
    } catch { /**/ }

    // 10. Online/offline tracking
    try {
      window.addEventListener('online', () => {
        this.write('info', 'network', 'Connection restored');
        this.addBreadcrumb('custom', 'Online');
      });
      window.addEventListener('offline', () => {
        this.write('warn', 'network', 'Connection lost');
        this.addBreadcrumb('custom', 'Offline');
      });
    } catch { /**/ }

    // Log session start
    this.write('info', 'session', 'Session started', {
      sessionId: this.sessionId,
      url: window.location.href,
      referrer: document.referrer || undefined,
      screenWidth: window.innerWidth,
      screenHeight: window.innerHeight,
      devicePixelRatio: window.devicePixelRatio,
      language: navigator.language,
      cookiesEnabled: navigator.cookieEnabled,
    });
  }

  // ── Remote Flush ──────────────────────────────────────────
  // Retries once with a 3 s delay on network failure (covers edge-function
  // cold-starts that cause the OPTIONS preflight to time out).
  async flushRemote(): Promise<boolean> {
    if (!this.config.remoteFlushUrl || this.remotePending.length === 0) return true;

    const batch = this.remotePending.splice(0, this.config.remoteFlushBatchSize);
    const origFetch = (window as unknown as Record<string, unknown>).__origFetch as typeof fetch || fetch;

    const attempt = async (): Promise<boolean> => {
      const res = await origFetch(this.config.remoteFlushUrl!, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ logs: batch, sessionId: this.sessionId }),
        keepalive: true,
      });
      return res.ok;
    };

    try {
      if (await attempt()) return true;
      // First attempt returned non-OK — retry once after 3 s
      await new Promise(r => setTimeout(r, 3000));
      if (await attempt()) return true;
      this.remotePending.unshift(...batch);
      return false;
    } catch {
      // Network error (cold-start CORS timeout) — retry once after 3 s
      try {
        await new Promise(r => setTimeout(r, 3000));
        if (await attempt()) return true;
      } catch { /* ignore */ }
      this.remotePending.unshift(...batch);
      return false;
    }
  }

  // ── Export ─────────────────────────────────────────────────
  /** Export as plain text */
  export(): string {
    return this.buffer.map(e => {
      const corr = e.correlationId ? ` [cid:${e.correlationId}]` : '';
      const dur = e.duration !== undefined ? ` (${e.duration}ms)` : '';
      const d = e.data ? ' ' + JSON.stringify(e.data) : '';
      return `${e.ts} [${e.level.toUpperCase().padEnd(7)}] [${e.module}]${corr}${dur} ${e.msg}${d}`;
    }).join('\n');
  }

  /** Export as JSON */
  exportJSON(): string {
    return JSON.stringify({
      metadata: {
        sessionId: this.sessionId,
        userId: this.userId,
        sessionDuration: Math.round((Date.now() - this.sessionStart) / 1000),
        pageViews: this.pageViews,
        exportedAt: new Date().toISOString(),
        totalEntries: this.buffer.length,
        errorCount: this.errorCount,
        userAgent: isBrowser ? navigator.userAgent : undefined,
      },
      entries: this.buffer,
      breadcrumbs: this.breadcrumbs,
      performance: this.perfSnapshots,
    }, null, 2);
  }

  /** Export as CSV */
  exportCSV(): string {
    const headers = 'timestamp,level,module,message,correlationId,duration,url\n';
    const rows = this.buffer.map(e => {
      const escapeCsv = (s: string) => `"${s.replace(/"/g, '""')}"`;
      return [
        e.ts,
        e.level,
        escapeCsv(e.module),
        escapeCsv(e.msg),
        e.correlationId || '',
        e.duration !== undefined ? String(e.duration) : '',
        e.url || '',
      ].join(',');
    }).join('\n');
    return headers + rows;
  }

  /** Download log file */
  download(format: 'txt' | 'json' | 'csv' = 'txt') {
    try {
      const sessionSecs = Math.round((Date.now() - this.sessionStart) / 1000);
      let content: string;
      let mimeType: string;

      if (format === 'json') {
        content = this.exportJSON();
        mimeType = 'application/json';
      } else if (format === 'csv') {
        content = this.exportCSV();
        mimeType = 'text/csv';
      } else {
        const header = [
          '═══════════════════════════════════════════════════════════════',
          '  CyberWiki × CyberMentor — Diagnostic Log',
          '═══════════════════════════════════════════════════════════════',
          `  Generated:    ${new Date().toISOString()}`,
          `  Session ID:   ${this.sessionId}`,
          `  User ID:      ${this.userId || 'anonymous'}`,
          `  Duration:     ${sessionSecs}s`,
          `  Page Views:   ${this.pageViews}`,
          `  Entries:      ${this.buffer.length}`,
          `  Errors:       ${this.errorCount}`,
          `  Warnings:     ${this.warnCount}`,
          `  User Agent:   ${isBrowser ? navigator.userAgent : 'N/A'}`,
          '═══════════════════════════════════════════════════════════════',
          '',
          '── BREADCRUMBS ────────────────────────────────────────────────',
          ...this.breadcrumbs.map(b => `  ${b.ts} [${b.type}] ${b.message}`),
          '',
          '── LOG ENTRIES ────────────────────────────────────────────────',
          '',
        ].join('\n');
        content = header + this.export();
        mimeType = 'text/plain';
      }

      const blob = new Blob([content], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = Object.assign(document.createElement('a'), {
        href: url,
        download: `cyberwiki-log-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.${format}`,
      });
      a.click();
      URL.revokeObjectURL(url);
    } catch { /**/ }
  }

  // ── Query/Filter API ──────────────────────────────────────
  query(opts: {
    level?: LogLevel | LogLevel[];
    module?: string;
    search?: string;
    since?: Date;
    until?: Date;
    correlationId?: string;
    limit?: number;
  }): LogEntry[] {
    let results = [...this.buffer];

    if (opts.level) {
      const levels = Array.isArray(opts.level) ? opts.level : [opts.level];
      results = results.filter(e => levels.includes(e.level));
    }
    if (opts.module) {
      results = results.filter(e => e.module === opts.module);
    }
    if (opts.search) {
      const q = opts.search.toLowerCase();
      results = results.filter(e => e.msg.toLowerCase().includes(q) || e.module.toLowerCase().includes(q));
    }
    if (opts.since) {
      const since = opts.since.toISOString();
      results = results.filter(e => e.ts >= since);
    }
    if (opts.until) {
      const until = opts.until.toISOString();
      results = results.filter(e => e.ts <= until);
    }
    if (opts.correlationId) {
      results = results.filter(e => e.correlationId === opts.correlationId);
    }
    if (opts.limit) {
      results = results.slice(-opts.limit);
    }
    return results;
  }

  // ── Lifecycle ─────────────────────────────────────────────
  clear() {
    this.buffer = [];
    this.breadcrumbs = [];
    this.perfSnapshots = [];
    this.timers.clear();
    this.remotePending = [];
    try { localStorage.removeItem(this.config.storageKey); } catch { /**/ }
    try { delete (window as unknown as Record<string, unknown>).__loggerInstalled; } catch { /**/ }
  }

  destroy() {
    if (this.remoteFlushTimer) clearInterval(this.remoteFlushTimer);
    if (this.perfSnapshotTimer) clearInterval(this.perfSnapshotTimer);
    this.flushRemote();
  }

  // ── Getters ───────────────────────────────────────────────
  get entries() { return [...this.buffer]; }
  get errorCount() { return this.buffer.filter(e => e.level === 'error' || e.level === 'fatal').length; }
  get warnCount() { return this.buffer.filter(e => e.level === 'warn').length; }
  get sessionInfo() {
    return {
      id: this.sessionId,
      userId: this.userId,
      duration: Math.round((Date.now() - this.sessionStart) / 1000),
      pageViews: this.pageViews,
      totalEntries: this.buffer.length,
      errorCount: this.errorCount,
      warnCount: this.warnCount,
    };
  }

  /** Get unique modules that have logged */
  get modules(): string[] {
    return [...new Set(this.buffer.map(e => e.module))];
  }

  /** Get log level distribution */
  get levelStats(): Record<string, number> {
    const stats: Record<string, number> = {};
    for (const e of this.buffer) {
      stats[e.level] = (stats[e.level] || 0) + 1;
    }
    return stats;
  }
}

// ── Singleton Export ─────────────────────────────────────────
export const log = new Logger();

if (IS_DEV || isBrowser) {
  try {
    (window as unknown as Record<string, unknown>).__log = log;
  } catch { /**/ }
}
