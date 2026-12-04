#!/usr/bin/env python3
"""Applies the v2 wiring to CourseTutorPage.tsx and App.tsx. Exact-string replacement with assertions.
Run from the project root:  python3 apply_v2_patch.py
Safe to re-run: it refuses to patch a file twice."""
import sys, pathlib

def patch(path, edits):
    p = pathlib.Path(path); s = p.read_text()
    if 'AI_V2' in s and path.endswith('CourseTutorPage.tsx'):
        print(f'{path}: already patched, skipping'); return
    if 'LessonCardsAdmin' in s and path.endswith('App.tsx'):
        print(f'{path}: already patched, skipping'); return
    for old, new in edits:
        assert s.count(old) == 1, f'{path}: anchor not found exactly once:\n{old[:120]}'
        s = s.replace(old, new)
    p.write_text(s); print(f'{path}: patched ({len(edits)} edits)')

patch('src/pages/CourseTutorPage.tsx', [
  # 1. imports
  ("import { log } from '@/lib/logger';\n",
   "import { log } from '@/lib/logger';\nimport { AI_V2 } from '@/lib/featureFlags';\nimport { TUTOR_V2_URL, fetchCardContext } from '@/lib/tutorV2';\n"),
  # 2. streaming core: rename, add engine param
  ("async function callAIStream(\n  sys: string,",
   "async function callAIStreamCore(\n  sys: string,"),
  ("  startTier: number = 1,  // which proxy tier to start from (1–5); >1 on client-side reconnect\n): Promise<string> {",
   "  startTier: number = 1,  // which proxy tier to start from (1–5); >1 on client-side reconnect\n  engine: 'v2' | 'legacy' = 'legacy',\n): Promise<string> {"),
  ("  const doFetch = (bearer: string) => fetch(PROXY, {\n    method : 'POST',\n    headers: { 'Content-Type': 'application/json', apikey: ANON_KEY, Authorization: `Bearer ${bearer}` },\n    signal,",
   "  const doFetch = (bearer: string) => fetch(engine === 'v2' ? TUTOR_V2_URL : PROXY, {\n    method : 'POST',\n    headers: { 'Content-Type': 'application/json', apikey: ANON_KEY, Authorization: `Bearer ${bearer}` },\n    signal,"),
  ("        return callAIStream(sys, history, onChunk, onUsage, task, signal, j.nextTier as number);",
   "        return callAIStreamCore(sys, history, onChunk, onUsage, task, signal, j.nextTier as number, engine);"),
  # 3. wrapper: v2 first, legacy fallback
  ("\n\n// ── Blocks-only prompt: generates the 5 supplementary callout sections ────────",
   """

// v2: try the fast tutor-v2 endpoint first; on any failure (not a user abort) fall back to the
// existing gemini-proxy chain so a v2 problem never leaves a student without an answer.
async function callAIStream(
  sys: string,
  history: Msg[],
  onChunk: (partial: string) => void,
  onUsage?: (u: AIUsage) => void,
  task: 'chat' | 'system' = 'chat',
  signal?: AbortSignal,
  startTier: number = 1,
): Promise<string> {
  if (AI_V2 && task === 'chat') {
    try {
      return await callAIStreamCore(sys, history, onChunk, onUsage, task, signal, 1, 'v2');
    } catch (e) {
      if ((e as Error).name === 'AbortError' || signal?.aborted) throw e;
      console.warn('[v2] tutor-v2 failed, falling back to legacy proxy:', (e as Error).message);
      onChunk(''); // wipe any partial text before the legacy stream starts
    }
  }
  return callAIStreamCore(sys, history, onChunk, onUsage, task, signal, startTier, 'legacy');
}


// ── Blocks-only prompt: generates the 5 supplementary callout sections ────────"""),
  # 4. cards instead of RAG for topic context
  ("  ): Promise<string> => {\n    try {\n      const tok = await getToken();\n      const res = await fetch(RAG_SEARCH_URL,",
   "  ): Promise<string> => {\n    if (AI_V2) {\n      // v2: pre-built lesson cards replace the RAG fetch (one DB read, no embedding call).\n      try { const cards = await fetchCardContext(courseId, topicName); if (cards) return cards; }\n      catch (e) { console.warn('[v2] card fetch failed, using RAG:', (e as Error).message); }\n    }\n    try {\n      const tok = await getToken();\n      const res = await fetch(RAG_SEARCH_URL,"),
])

patch('src/App.tsx', [
  ('import AdminDashboard from "./pages/AdminDashboard";\n',
   'import AdminDashboard from "./pages/AdminDashboard";\nimport LessonCardsAdmin from "./pages/LessonCardsAdmin";\n'),
  ('          <Route path="/admin"                     element={<AdminDashboard />} />\n',
   '          <Route path="/admin"                     element={<AdminDashboard />} />\n          <Route path="/admin/lesson-cards"        element={<LessonCardsAdmin />} />\n'),
])
