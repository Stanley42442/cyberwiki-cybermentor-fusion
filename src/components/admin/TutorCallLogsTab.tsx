import { useCallback, useEffect, useMemo, useState } from "react";
import { Copy, RefreshCw, ChevronDown, ChevronUp } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";

type TutorCallLog = {
  id: string;
  created_at: string;
  request_id: string;
  user_id: string | null;
  client: string;
  kind: string;
  provider: string;
  model: string;
  outcome: "ok" | "lost_hedge" | "failed" | "truncated";
  system_prompt: string;
  contents: unknown;
  output: string;
  finish_reason: string | null;
  ttft_ms: number | null;
  total_ms: number;
  error: string | null;
};

const fieldClass = "min-w-0 rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground";

export default function TutorCallLogsTab() {
  const [rows, setRows] = useState<TutorCallLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [userFilter, setUserFilter] = useState("");
  const [kindFilter, setKindFilter] = useState("all");
  const [modelFilter, setModelFilter] = useState("all");
  const [outcomeFilter, setOutcomeFilter] = useState("all");
  const [expanded, setExpanded] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data, error: queryError } = await supabase
      .from("tutor_call_logs" as any)
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100);
    if (queryError) {
      setError(queryError.message);
      setRows([]);
    } else {
      setRows((data ?? []) as unknown as TutorCallLog[]);
    }
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const models = useMemo(() => [...new Set(rows.map(row => row.model))].sort(), [rows]);
  const kinds = useMemo(() => [...new Set(rows.map(row => row.kind))].sort(), [rows]);
  const filtered = useMemo(() => rows.filter(row =>
    (!userFilter || (row.user_id ?? "").toLowerCase().includes(userFilter.toLowerCase())) &&
    (kindFilter === "all" || row.kind === kindFilter) &&
    (modelFilter === "all" || row.model === modelFilter) &&
    (outcomeFilter === "all" || row.outcome === outcomeFilter)
  ), [rows, userFilter, kindFilter, modelFilter, outcomeFilter]);

  const copy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(label + " copied");
    } catch {
      toast.error("Clipboard access was unavailable");
    }
  };

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-foreground">Tutor call logs</h2>
          <p className="text-xs text-muted-foreground">Newest 100 provider attempts. Prompt and response contents are visible only to admins.</p>
        </div>
        <button onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground disabled:opacity-50">
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <input className={fieldClass} value={userFilter} onChange={event => setUserFilter(event.target.value)} placeholder="Filter user ID" aria-label="Filter by user ID" />
        <select className={fieldClass} value={kindFilter} onChange={event => setKindFilter(event.target.value)} aria-label="Filter by kind">
          <option value="all">All kinds</option>{kinds.map(kind => <option key={kind} value={kind}>{kind}</option>)}
        </select>
        <select className={fieldClass} value={modelFilter} onChange={event => setModelFilter(event.target.value)} aria-label="Filter by model">
          <option value="all">All models</option>{models.map(model => <option key={model} value={model}>{model}</option>)}
        </select>
        <select className={fieldClass} value={outcomeFilter} onChange={event => setOutcomeFilter(event.target.value)} aria-label="Filter by outcome">
          <option value="all">All outcomes</option>
          <option value="ok">OK</option><option value="lost_hedge">Lost hedge</option><option value="failed">Failed</option><option value="truncated">Truncated</option>
        </select>
      </div>

      {error && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">Could not load tutor logs: {error}. Confirm the migration has been applied and this account has admin access.</div>}
      {loading && <p className="py-8 text-center text-sm text-muted-foreground">Loading tutor logs…</p>}
      {!loading && !error && filtered.length === 0 && <p className="rounded-xl border border-border p-8 text-center text-sm text-muted-foreground">No tutor call logs match these filters.</p>}

      <div className="space-y-2">
        {filtered.map(row => {
          const open = expanded === row.id;
          return (
            <article key={row.id} className="rounded-xl border border-border bg-card">
              <button onClick={() => setExpanded(open ? null : row.id)} aria-expanded={open} className="flex w-full flex-wrap items-center gap-3 p-3 text-left">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-foreground">{row.provider} · {row.model}</span>
                  <span className="block text-xs text-muted-foreground">{new Date(row.created_at).toLocaleString()} · {row.kind} · {row.client} · {row.user_id ?? "deleted user"}</span>
                </span>
                <span className={`rounded-full px-2 py-1 text-xs ${row.outcome === "failed" ? "bg-destructive/10 text-destructive" : row.outcome === "ok" ? "bg-primary/10 text-primary" : "bg-secondary text-muted-foreground"}`}>{row.outcome}</span>
                <span className="text-xs text-muted-foreground">{row.ttft_ms ?? "—"} ms TTFT · {row.total_ms} ms total</span>
                {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </button>
              {open && (
                <div className="space-y-3 border-t border-border p-3">
                  <div className="grid grid-cols-2 gap-2 text-xs text-muted-foreground sm:grid-cols-4">
                    <span>Request: <code>{row.request_id}</code></span><span>Finish: {row.finish_reason ?? "—"}</span><span>TTFT: {row.ttft_ms ?? "—"} ms</span><span>Total: {row.total_ms} ms</span>
                  </div>
                  {row.error && <p className="rounded-lg bg-destructive/5 p-2 text-xs text-destructive">{row.error}</p>}
                  {([
                    ["System prompt", row.system_prompt],
                    ["Contents sent", JSON.stringify(row.contents, null, 2)],
                    ["Raw model output", row.output],
                  ] as const).map(([label, value]) => (
                    <div key={label} className="min-w-0">
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold text-foreground">{label}</h3>
                        <button onClick={() => void copy(value, label)} className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-muted-foreground hover:text-foreground"><Copy className="h-3 w-3" /> Copy</button>
                      </div>
                      <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/50 p-3 text-xs text-foreground">{value || "(empty)"}</pre>
                    </div>
                  ))}
                </div>
              )}
            </article>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">Showing {filtered.length} of {rows.length} loaded records. The database retains logs for 30 days.</p>
    </section>
  );
}
