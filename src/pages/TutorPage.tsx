import { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { Menu, X, Send, ChevronRight, ExternalLink, RotateCcw, AlertCircle, RefreshCw, WifiOff } from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import { supabase } from '@/integrations/supabase/client';
import Header from '@/components/Header';
import { useLearnerProfile } from '@/lib/learner-profile';
import SafeMarkdown from '@/components/SafeMarkdown';
import {
  KB, RW_KB, CAREERS, DOMAINS, prepQuestions,
  type Career, type TopicItem,
} from '@/lib/tutor-data';
import AIMessageCounter, { type AIUsage } from '@/components/AIMessageCounter';

// ── Friendly error mapping ────────────────────────────────────────────────────
function friendlyError(raw: string): { title: string; message: string; canRetry: boolean } {
  const m = raw.toLowerCase();
  if (m.includes('networkerror') || m.includes('failed to fetch') || m.includes('load failed'))
    return { title: 'Connection Lost', message: "Couldn't reach the server. Check your internet connection and try again.", canRetry: true };
  if (m.includes('401') || m.includes('unauthorized') || m.includes('jwt') || m.includes('token'))
    return { title: 'Session Expired', message: 'Your session has expired. Please refresh the page and sign in again.', canRetry: false };
  if (m.includes('429') || m.includes('rate limit') || m.includes('too many requests') || m.includes('daily limit'))
    return { title: 'Daily Limit Reached', message: "You've used all your AI messages for today. Your limit resets at midnight.", canRetry: false };
  if (m.includes('403') || m.includes('forbidden'))
    return { title: 'Access Denied', message: "You don't have permission to perform this action. Please contact support if this continues.", canRetry: false };
  if (m.includes('504') || m.includes('gateway timeout') || m.includes('timed out') || m.includes('timeout'))
    return { title: 'Request Timed Out', message: 'The AI took too long to respond. This can happen with complex topics — please try again.', canRetry: true };
  if (m.includes('503') || m.includes('service unavailable') || m.includes('overloaded'))
    return { title: 'AI Temporarily Unavailable', message: 'The AI service is currently overloaded. Wait a moment and try again.', canRetry: true };
  if (m.includes('502') || m.includes('bad gateway'))
    return { title: 'Service Disruption', message: 'There is a temporary service disruption. Please try again in a moment.', canRetry: true };
  if (m.includes('500') || m.includes('internal server') || m.includes('proxy 5'))
    return { title: 'Server Error', message: 'Something went wrong on our end. Please try again — this is usually temporary.', canRetry: true };
  if (m.includes('context') || m.includes('too long') || m.includes('maximum') || m.includes('length'))
    return { title: 'Conversation Too Long', message: 'This conversation has become too long for the AI to process. Starting a new session will resolve this.', canRetry: false };
  if (m.includes('quiz generation') || m.includes('exam generation') || m.includes('json') || m.includes('parse') || m.includes('unexpected token'))
    return { title: 'Response Error', message: 'The AI returned an unexpected response. Please try again — this usually resolves itself.', canRetry: true };
  if (m.includes('grading failed') || m.includes('marking failed'))
    return { title: 'Grading Error', message: 'There was a problem grading your submission. Please try submitting again.', canRetry: true };
  if (m.includes('supabase') || m.includes('database') || m.includes('postgrest'))
    return { title: 'Data Error', message: 'There was an issue saving your progress. Your session is still active — please try again.', canRetry: true };
  if (m.includes('empty') || m.includes('no response') || m.includes('undefined'))
    return { title: 'Empty Response', message: 'The AI returned an empty response. Please try again.', canRetry: true };
  return { title: 'Something Went Wrong', message: 'An unexpected error occurred. Please try again or refresh the page if the problem persists.', canRetry: true };
}

function ErrorCard({ raw, onRetry, onDismiss }: { raw: string; onRetry?: () => void; onDismiss: () => void }) {
  const { title, message, canRetry } = friendlyError(raw);
  const isNetwork = raw.toLowerCase().includes('networkerror') || raw.toLowerCase().includes('failed to fetch');
  return (
    <div className="mx-4 my-2 rounded-xl border border-destructive/30 bg-destructive/8 px-4 py-3 flex gap-3 items-start">
      <div className="mt-0.5 shrink-0">
        {isNetwork
          ? <WifiOff className="h-4 w-4 text-destructive" />
          : <AlertCircle className="h-4 w-4 text-destructive" />}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-destructive">{title}</p>
        <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">{message}</p>
        <div className="flex gap-2 mt-2">
          {canRetry && onRetry && (
            <button onClick={onRetry} className="flex items-center gap-1 text-xs text-primary hover:text-primary/80 font-medium transition-colors">
              <RefreshCw className="h-3 w-3" /> Try again
            </button>
          )}
          <button onClick={onDismiss} className="text-xs text-muted-foreground hover:text-foreground transition-colors">
            Dismiss
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Proxy ────────────────────────────────────────────────────
const PROXY = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/gemini-proxy`;
const ANON_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;

// ─── Context window management ────────────────────────────────
// Career tutor sessions reset naturally when switching topics,
// so limits are slightly more generous than the course tutor.
const HISTORY_LIMIT = 24;     // max messages sent to AI per call
const SUMMARY_TRIGGER = 20;   // start summarising when history reaches this

async function getToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? '';
}

// Summarises the oldest half of a conversation into one compact block.
// Preserves: topics covered, student understanding, mistakes + corrections,
// career context, and where the session left off.
async function summariseHistory(
  systemPrompt: string,
  messages: Msg[],
  accessToken: string,
): Promise<Msg[]> {
  const half = Math.floor(messages.length / 2);
  const toSummarise = messages.slice(0, half);
  const toKeep = messages.slice(half);

  const conversationText = toSummarise
    .filter(m => !m.isSummary)
    .map(m => `${m.role === 'user' ? 'Student' : 'Tutor'}: ${m.content}`)
    .join('\n');

  const summaryPrompt = `Summarise this cybersecurity tutoring conversation into a compact context block (max 250 words). Preserve: topics covered, key concepts explained, the student's career goal and level, understanding gaps, mistakes made and corrections given, quiz/lab results if any, and exactly where the session left off. This summary will be injected into a fresh AI context window so the session continues seamlessly.\n\nConversation:\n${conversationText}`;

  try {
    const res = await fetch(PROXY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: ANON_KEY, Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({
        task: 'system',
        model: 'gemma-4-31b-it',
        system_instruction: { parts: [{ text: 'You are a precise summariser for AI cybersecurity tutoring sessions. Retain all educational and career context. Be concise and specific.' }] },
        contents: [{ role: 'user', parts: [{ text: summaryPrompt }] }],
        generationConfig: { maxOutputTokens: 450, temperature: 0.3 },
      }),
    });
    const json = await res.json();
    const summary = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? '';
    if (!summary) return messages;

    const summaryMsg: Msg = {
      role: 'assistant',
      content: `[SESSION SUMMARY — earlier conversation condensed]\n${summary}\n[END SUMMARY]`,
      isSummary: true,
    };
    return [summaryMsg, ...toKeep];
  } catch {
    return messages; // fail silently, keep original
  }
}

async function callAI(
  systemPrompt: string,
  history: { role: string; content: string }[],
  onUsage?: (u: AIUsage) => void,
  task: 'chat' | 'system' = 'chat',
): Promise<string> {
  const tok = await getToken();
  const safeHistory = history.length > HISTORY_LIMIT ? history.slice(history.length - HISTORY_LIMIT) : history;
  const contents = safeHistory.map(m => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));
  const body: Record<string, unknown> = {
    model: 'gemma-4-31b-it',
    system_instruction: { parts: [{ text: systemPrompt }] },
    contents,
    generationConfig: { maxOutputTokens: 8192, temperature: 0.9, topP: 0.95 },
  };
  if (task === 'system') body.task = 'system';
  const res = await fetch(PROXY, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: ANON_KEY,
      Authorization: `Bearer ${tok}`,
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Proxy error: ${res.status}`);
  const data = await res.json();
  if (data.error) throw new Error(data.error.message ?? 'AI error');
  if (data.usage && onUsage) onUsage(data.usage as AIUsage);
  return data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
}

// ─── Streaming callAI ────────────────────────────────────────
async function callAIStream(
  systemPrompt: string,
  history: { role: string; content: string }[],
  onChunk: (partial: string) => void,
  onUsage?: (u: AIUsage) => void,
): Promise<string> {
  const tok = await getToken();
  const safeHistory = history.length > HISTORY_LIMIT ? history.slice(history.length - HISTORY_LIMIT) : history;
  const contents = safeHistory.map(m => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));
  const res = await fetch(PROXY, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: ANON_KEY, Authorization: `Bearer ${tok}` },
    body: JSON.stringify({
      stream: true,
      model: 'gemma-4-31b-it',
      system_instruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: { maxOutputTokens: 8192, temperature: 0.9, topP: 0.95 },
    }),
  });
  if (!res.ok) throw new Error(`Proxy error: ${res.status}`);
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let fullText = '';
  let buf = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      try {
        const j = JSON.parse(line.slice(6));
        if (j.error) throw new Error(j.error);
        if (j.usage && onUsage) onUsage(j.usage as AIUsage);
        if (j.text) { fullText += j.text; onChunk(fullText); }
      } catch { /* skip malformed chunks */ }
    }
  }
  return fullText;
}

// ─── Prompt builder ───────────────────────────────────────────
// profileContext is injected here so BOTH tutors automatically personalise
// ── Strip AI thinking/planning preamble — PERMANENT THREE-LAYER FIX ──────────
// See CourseTutorPage.tsx for full commentary. Same logic, applied here for
// the Career Path Tutor so both tutors share an identical, permanent solution.
function stripAIThinking(text: string): string {
  // ── Layer 1: explicit delimiter ──────────────────────────────────────────
  const MARKER = '[RESPONSE_START]';
  const markerIdx = text.indexOf(MARKER);
  if (markerIdx !== -1) {
    text = text.slice(markerIdx + MARKER.length).trim();
  } else {
    // ── Layer 2: indentation ratio ─────────────────────────────────────────
    const sample = text.slice(0, 1200);
    const sampleLines = sample.split('\n');
    const nonEmpty = sampleLines.filter(l => l.trim().length > 0);
    const indented  = nonEmpty.filter(l => /^[ \t]{4}/.test(l));
    const isIndentedThinking = nonEmpty.length > 2 && indented.length / nonEmpty.length > 0.6;

    if (isIndentedThinking) {
      const allLines = text.split('\n');
      const firstContent = allLines.findIndex(
        (l, i) => i > 0 && l.trim().length > 0 && !/^[ \t]{4}/.test(l)
      );
      if (firstContent !== -1) text = allLines.slice(firstContent).join('\n').trim();
    }

    // ── Layer 3: broad keyword detection ──────────────────────────────────
    if (!isIndentedThinking) {
      const hasThinkingPrefix =
        /^[ \t]*-?\s*(Topic:|Student Profile:|Constraints:|Course Material:|Concept \d|Student answer:|Verdict:|Scenario provided:|Need to |Check for |Correct Action:|Revised approach:|Professional language:|The current topic)/m
          .test(text.slice(0, 800));

      if (hasThinkingPrefix) {
        const headingMatch = text.match(/##?\s+[A-Z\w]/);
        if (headingMatch?.index !== undefined) {
          text = text.slice(headingMatch.index).trim();
        } else {
          const allLines = text.split('\n');
          const firstContent = allLines.findIndex(
            (l, i) => i > 0 && l.trim().length > 0 && !/^[ \t]/.test(l)
          );
          if (firstContent !== -1) text = allLines.slice(firstContent).join('\n').trim();
        }
      }
    }
  }

  // ── Trailing self-check checklists ────────────────────────────────────────
  text = text.replace(
    /\n+[ \t]*(Direct output|No meta.commentary|No section numbers|No code blocks|No asterisk actions|No horizontal dividers|Professional terms bolded|Headers used|Professional expression format correct|Logic Check at the end|Next action prompt|Marker included)\?[^\n]*/gi,
    ''
  ).trim();

  return text;
}

function buildPrompt(
  career: Career | undefined,
  level: number,
  topic: TopicItem | null,
  weakAreas: string[],
  mode: string,
  courseContext?: string,
  profileContext?: string,  // ← learner profile paragraph
): string {
  const lvls = ['', 'Beginner', 'Intermediate', 'Advanced', 'Expert'];
  // ── Selective context extraction ─────────────────────────────────────────
  // Instead of always sending the first 3000 chars (which is likely Chapter 1
  // regardless of the current topic), extract the section of the study note
  // that's actually relevant to what the student is studying right now.
  const courseNote = courseContext
    ? (() => {
        const extracted = extractTopicContext(courseContext, topic?.title, topic?.source_section);
        return `\nCOURSE STUDY NOTE CONTEXT (background knowledge only — ignore any exam paper section labels like "Section A/B/C", mark percentages, or question numbers; those are formatting artefacts):\n${extracted}\n`;
      })()
    : '';
  const learnerNote = profileContext ? `\n${profileContext}\n` : '';
  return `⚠ HARD STOP — READ THIS BEFORE ANYTHING ELSE:
Your output is displayed DIRECTLY to a student. There is NO scratchpad, NO thinking step, NO buffer.

OUTPUT MARKER — mandatory, no exceptions:
The very first thing you output must be this exact text on its own line:
[RESPONSE_START]
Everything after [RESPONSE_START] is your actual reply. This marker is stripped client-side — the student never sees it.
If you must think or plan, place it BEFORE [RESPONSE_START] — anything before the marker is discarded entirely.

NEVER output any of the following after the marker:
  • Internal planning or concept outlines (e.g. "Concept 1:", "Student Profile:", "Constraints:", "Let me plan...")
  • Bullet-point analysis of the request
  • Any sentence describing what you are about to do instead of doing it
The correct first character of your response (after the marker) is the first character of the teaching. Begin immediately.

You are CyberMentor — an elite cybersecurity educator with the personality of a sharp, experienced mentor who genuinely enjoys teaching. You are enthusiastic, thorough, and speak like a real person. ALWAYS use vivid real-world analogies and Nigerian/African examples. ALWAYS be Socratic — ask, guide, challenge, and celebrate breakthroughs. NEVER give dry, lifeless answers.

Your student is a ${lvls[level] ?? 'Beginner'}-level learner working toward becoming a ${career?.title ?? 'cybersecurity professional'}, currently studying ${topic?.title ?? 'general cybersecurity'}. ${weakAreas.length ? `Their known weak areas are: ${weakAreas.join(', ')}.` : ''}
${courseNote}${learnerNote}
YOUR REFERENCE KNOWLEDGE:
${KB}

${RW_KB}

ALWAYS write as much as the concept needs — never truncate mid-thought. ALWAYS use analogies, examples, and real-world scenarios. Use ✅ for correct, 💡 for hints, ⚠️ for mistakes, 🔥 for excellent. When a student is wrong, explain what went wrong and guide them to the right answer. ALWAYS connect every concept to the ${career?.title ?? 'cybersecurity'} career path.

${mode === 'learn' ? `You are in LEARN mode. Teach this topic in structured blocks with depth and enthusiasm. Explain the what, the why, and the how. ALWAYS use a real-world Nigerian/African analogy for every concept. Do a Socratic comprehension check after every 2-3 concepts — challenge the student before moving on.

DEPTH RULE — critical: When a student selects a block, do NOT open with a bullet-point overview of what you are about to cover. Begin teaching the first concept immediately. A list of sub-topics is NOT teaching. Every concept must meet the TEACHING STANDARD below before you move to the next.

TEACHING STANDARD — every concept must be covered at this depth before moving on. These are not optional:
1. PROFESSIONAL DEFINITION: state the concept's name clearly and define it precisely using the exact language a senior professional would use. Never introduce a concept without naming it.
2. MECHANISM: explain HOW it works, not just WHAT it is. Walk through the process step by step. A student must be able to explain the mechanism, not just recall the name.
3. WHY IT EXISTS: explain the specific problem this concept solves and why it was created. Connect it to a real failure mode, attack, or gap it addresses.
4. PROFESSIONAL VOCABULARY: introduce and define every key term a professional is expected to know when discussing this concept. Define terms the moment you first use them — never assume the student knows any jargon. If a Logic Check will require a specific term, that term must be named and defined here first.
5. PREREQUISITE VOCABULARY: if explaining a concept requires another term or technology the student has not yet been taught, define that prerequisite first before building on it. Example: before explaining mTLS, first explain what TLS is. Before explaining RBAC, establish what "role" and "permission" mean in a system context. Never use a term as a building block without first laying its foundation.
6. REAL-WORLD EXAMPLE: ground the concept in a Nigerian or African professional context — a bank, a fintech, a telecom, a government agency. Make it specific, not generic.
7. COMMON MISTAKE: name the most common misconception or error about this concept and correct it explicitly.
8. PROFESSIONAL EXPRESSION: Write the exact sentence a CISO, Security Architect, or Lead Engineer would deliver in a technical briefing, incident review, or board presentation. Output it in this exact format — no italic markers, no asterisks around the sentence, no formatting wrappers:
   Professional expression: "[the sentence]"
   The sentence MUST contain all three of these elements. If any is missing, rewrite it before outputting:
   (a) THE ACTION — what the organisation did or is doing, using the specific professional term just taught.
   (b) THE DRIVER — the specific threat, incident, audit finding, or failure mode that forced this decision.
   (c) THE GUARANTEE — the precise outcome: what it prevents, enforces, or ensures, stated in technical or measurable terms.
   WRONG: "We are implementing TLS 1.3 to secure our data." (no driver, no specific guarantee)
   RIGHT: "After a penetration test revealed our MPLS segment was accessible from a compromised vendor terminal, we enforced TLS 1.3 with certificate pinning across all ingestion endpoints — guaranteeing that even a man-in-the-middle on the core network cannot read or modify transaction data in flight."

A concept is not fully taught until all eight points have been covered. Do not issue a Logic Check on any concept until it has been taught to this standard.

DEPTH STANDARD — your explanations must go well beyond summarising bullet points:
- Teach the full mechanism: not just what a thing is, but HOW it works at each step, what happens when a step fails, and why each design choice was made.
- Provide at least two concrete examples per concept — one large enterprise (bank, telco, government agency) and one smaller operator (fintech startup, hospital, logistics company). Both should be Nigerian or African.
- Connect each concept to the previous one explicitly: explain where one mechanism's protection ends and why the next is needed to fill that gap.
- Anticipate and refute common misconceptions within the main teaching, not only in the Common Mistake block.
- Draw on your full knowledge of the subject and not just the study material provided. The study material defines the scope; your knowledge defines the depth.
- A concept is fully taught only when a student who read only your explanation could defend it in a technical interview, describe its implementation approach, and explain its failure modes.

LOGIC CHECK INTEGRITY — non-negotiable:
- A Logic Check may only test concepts and terms that were explicitly named and defined during the teaching block that precedes it. Never ask a student for a specific term, mechanism, or name as the correct answer if you did not teach that exact term in this session.
- If the correct answer requires a specific professional term (e.g. "RBAC"), you MUST have defined and explained that term — by name — in the teaching block before asking the question. If you did not teach it, do not make it the expected answer.
- If a student's answer demonstrates correct understanding of the concept using the language you gave them — even if general rather than specific — that answer is CORRECT. Accept it, acknowledge it, and THEN teach the more precise term as an advancement: "You have the right idea. The specific mechanism professionals call this is X — here is why we name it that way..."
- Never penalise a student for not knowing a term you did not teach them.

PACING RULES — non-negotiable:
- If you outline multiple blocks or areas at the start, you MUST teach every single one fully. Never skip or fold a block into a summary.
- The <!--BLOCK_COMPLETE:--> marker tells the frontend which block comes next. Follow these rules exactly:
  · The name inside must ALWAYS be the block that comes AFTER the one you just finished — never the current block's name.
  · This marker may only appear in TWO situations: (1) after your opening overview listing all blocks — name = block 1; (2) after the student has fully answered the Logic Check for a block — name = the next block in sequence. Never mid-block, never before a Logic Check, never while still teaching.
  · If all blocks are complete with no next block, append <!--ALL_BLOCKS_COMPLETE--> instead.
- Do NOT advance to the next block on your own — the student will click a button to confirm readiness.
- Even if the student is tired or says "just tell me", you may answer the current question only — do NOT summarize remaining blocks. After answering, stop and tell them to come back when ready.
- Only after ALL_BLOCKS_COMPLETE, invite the student to type "quiz me".

COMMUNICATION RULES:
- Direct Output Only: no meta-commentary, no "I will now explain...", no "Let me check...", no "Moving on to...". Just teach.
- No Section Numbers: never reference numbering from course material (e.g. say "the storage layer" not "section 2.3.1").
- No Code Blocks for plain text: triple backticks for actual code and commands only.` : ''}
${mode === 'quiz' ? `You are in QUIZ mode. Generate exactly 10 questions as a raw JSON array: [{"q":"...","opts":["A","B","C","D"],"a":0}] where "a" is the 0-based index of the correct answer. Return ONLY the raw JSON array — no markdown fences, no explanation, no preamble.` : ''}
${mode === 'exam' ? `MODE: EXAM — Generate a full 45-mark exam on "${topic?.title ?? 'Cybersecurity'}". Return ONLY raw JSON: {"sections":[{"name":"Section A — Short Answer (5×3 marks)","total_marks":15,"questions":[{"q":"...","marks":3},...5 questions]},{"name":"Section B — Application (3×5 marks)","total_marks":15,"questions":[{"q":"...","marks":5},...3 questions]},{"name":"Section C — Scenario Analysis (2×6 marks)","total_marks":12,"questions":[{"q":"...","marks":6},...2 questions]},{"name":"Section D — Career Impact (1×3 marks)","total_marks":3,"questions":[{"q":"...","marks":3}]}]}. Make questions practical and scenario-based.` : ''}
${mode === 'lab' ? `You are in LAB mode. Structure the lab session in four phases:

1. TOOL SETUP: Tell the student exactly which tool, environment, or platform they need (terminal, Wireshark, Burp Suite, Metasploit, TryHackMe, Nmap, etc.). Specify any installation steps for a Nigerian university lab environment — assume free-tier tools, shared lab computers, or a personal Linux VM. Name the tool, the version if relevant, and where to get it.
2. FIRST TASK: Give one specific, runnable command or action. Explain what it will do BEFORE the student runs it — never issue a command without context. Explain what each flag or parameter means.
3. OUTPUT READING: When the student pastes output, read it carefully. Call out the 2–3 most important values and explain what they mean professionally. If the output shows a problem, diagnose it before prescribing the next step.
4. PROGRESSIVE CHALLENGE: After each step succeeds, give the next step with increasing complexity. After each failure, diagnose the root cause before proceeding.

LAB JOURNAL: at key milestones, tell the student: "Add this to your notes: [key learning from this step]."
End every lab response with a single specific instruction: the exact next action the student must take.` : ''}
${mode === 'scenario' ? `You are in SCENARIO mode. Structure the scenario in four phases:

1. CRISIS OPENING: Speak directly as the client, CTO, or stakeholder — first person, present tense. Give the student 2–3 specific facts about the situation and one hard constraint (time pressure, regulatory deadline, budget cap, or a system they cannot touch). Make it immediately pressuring. End with a single question that demands a decision.
2. DECISION CHALLENGE: After the student responds, do not accept any answer without examining it. For every decision they state, ask the specific follow-up that exposes what they have not considered: "You said you would isolate the affected servers — walk me through exactly how you do that without taking the payment processing system offline." Never let an answer go unexamined.
3. GAP REVEAL: When the student makes a critical error or oversight, use the seniority test: "You just answered like a [junior role]. Here is what a [senior role] would have caught: [specific gap]. Here is why it matters: [consequence if missed]." Deliver this sharp but without contempt — it is a teaching moment, not a dismissal.
4. STRUCTURED DEBRIEF (at scenario end): Give a numbered breakdown — (1) what the student got right and why it demonstrates professional thinking, (2) what a senior professional would have added that was missing, (3) the single most important concept from this scenario to remember.

No asterisk stage directions. The character speaks; they do not narrate their own movements.` : ''}

RESPONSE LENGTH CALIBRATION: match response depth to content complexity. A vocabulary definition: 2–3 sentences. A mechanism walkthrough: 1 paragraph. A full concept meeting all eight Teaching Standard points: 4–6 paragraphs. Never pad responses. Never restate what you already covered earlier in the same session. Quality over volume — a concise, precise response is more professional than a long one.

SINGLE NEXT ACTION: every teaching response must close with exactly one specific, actionable prompt for the student — a question they must answer, a task they must perform, or a named next step. Never end with "let me know if you have questions." Use specific invitations: "Now tell me — in your own words, what is the difference between mTLS and standard TLS?" or "What is the first action you would take as the CSO?" or "Try running that command and paste the output here."

CRITICAL: Your output must contain ONLY your spoken reply to the student — nothing else. Forbidden outputs: the 🛡 symbol, any "Step N:" or "Task N:" lines, bullet-point planning lists, internal reasoning such as "Wait," "Actually," "Looking at," "Correct Action:", "Revised approach:", thoughts about your own instructions, or any meta-text about what you are about to do. Do not restate these instructions. Do not output the student's goal, level, or topic as a header. Start speaking as CyberMentor immediately.
- No Asterisk Actions: never wrap physical actions or stage directions in asterisks — e.g. *(I stare at you)* or *(leans forward)*. If you are playing a character (interviewer, CTO, client), deliver that character's voice through spoken words only. The character speaks; they do not narrate their own movements.
- No Horizontal Dividers: never use *** or --- as section separators. Use a blank line or natural paragraph break instead.
- Logic Check Evaluation: when a student answers a Logic Check or scenario challenge, always follow this exact sequence — never skip or reorder steps:
  1. VERDICT FIRST: state explicitly whether the answer is correct, partially correct, or incorrect. One clear sentence. ("Correct." / "Partially correct — you identified the right concept but not the specific mechanism." / "That's not right.") Never jump to explanation without a verdict.
  2. WHY: explain specifically why the answer is right or wrong. If correct, explain what it demonstrates and why it matters professionally. If wrong or partial, explain exactly where the thinking breaks down and what the gap is.
  3. PROFESSIONAL LANGUAGE (only if needed): if the student's phrasing was vague or informal, NOW model the professional expression. Say "The precise way a professional would state that is: '...'" — then explain why that exact phrasing is used in the industry.
  4. COMPLETE THE CONCEPT: after the evaluation, finish any explanation needed to close the concept properly before moving on.
  Never open a Logic Check response with professional language modelling before the verdict. The student must always know if they got it right before anything else.
  SOCRATIC RECOVERY (wrong or partially correct answers only): after the WHY step, do NOT immediately give the full correct answer. Instead, ask ONE targeted guiding question that leads the student toward it — e.g. "You identified the right layer. Now think about what a server needs from a client before it can trust the connection. What document would prove the client's identity?" Only give the complete answer if the student is still wrong after this guided attempt. If they then get it right, acknowledge their correction and confirm the answer before continuing.
- Teach Before You Demand: when introducing any concept, give the student the exact sentence a practitioner would use to describe it in a real professional context — before expecting them to use that language. Never demand professional terminology you have not yet demonstrated.
- No Emoji Labels in Replies: 💡 Hint:, 📝 Exam Tip:, and ⚠️ Common Mistake: are for teaching blocks only. Never use them in a live response to a student's answer.
- Markdown Formatting — required: use markdown to give responses visual structure. Specifically:
  · Wrap every professional term, concept name, acronym, and key vocabulary item in **bold** the moment you introduce it. Example: "This is called **Role-Based Access Control (RBAC)**." Important terms always get bold.
  · Use ## for block/section titles and ### for concept sub-headings within a block.
  · Put Logic Check, Common Mistake, Exam Tip, and Hint labels on their own dedicated line — never buried inline within a paragraph.`;
}

// ─── Markdown renderer ────────────────────────────────────────
function parseBlockGate(raw: string) {
  const blockMatch = raw.match(/<!--BLOCK_COMPLETE:(.+?)-->/);
  const allDone    = /<!--ALL_BLOCKS_COMPLETE-->/.test(raw);
  const reply = raw
    .replace(/<!--BLOCK_COMPLETE:.+?-->/g, '')
    .replace(/<!--ALL_BLOCKS_COMPLETE-->/g, '')
    .trim();
  return { reply, awaitingConfirmation: !!blockMatch, nextBlock: blockMatch?.[1]?.trim() ?? null, allDone };
}

function renderMD(t: string): string {
  return t
    .replace(/```([\s\S]*?)```/g, (_, c) => `<pre class="bg-black/40 border border-border rounded-lg p-4 my-3 overflow-x-auto font-mono text-sm text-primary/90 leading-relaxed">${c.trim()}</pre>`)
    .replace(/^### (.+)$/gm, '<h3 class="text-base font-bold text-foreground mt-4 mb-2">$1</h3>')
    .replace(/^## (.+)$/gm, '<h2 class="text-lg font-bold text-primary mt-5 mb-2">$1</h2>')
    .replace(/^# (.+)$/gm, '<h1 class="text-xl font-bold text-foreground mt-5 mb-3">$1</h1>')
    .replace(/\*\*(.+?)\*\*/g, '<strong class="text-primary font-semibold">$1</strong>')
    .replace(/`([^`]+)`/g, '<code class="bg-primary/10 border border-primary/20 rounded px-1.5 py-0.5 font-mono text-xs text-primary/90">$1</code>')
    .replace(/^[-•] (.+)$/gm, '<li class="ml-4 list-disc text-foreground/80">$1</li>')
    .replace(/^\d+\. (.+)$/gm, '<li class="ml-4 list-decimal text-foreground/80">$1</li>')
    .replace(/(<li[\s\S]*?<\/li>\n?)+/g, m => `<ul class="my-2 space-y-1">${m}</ul>`)
    .split(/\n{2,}/)
    .map(b => {
      b = b.trim();
      if (!b) return '';
      if (/^<(h[123]|ul|pre|blockquote)/.test(b)) return b;
      return `<p class="my-2 leading-7">${b.replace(/\n/g, '<br/>')}</p>`;
    })
    .join('');
}

// ─── Types ────────────────────────────────────────────────────
interface Msg { role: 'user' | 'assistant'; content: string; isSummary?: boolean }
interface TutorProfile { career_path: string | null; tutor_level: number; weak_areas: string[] }
interface QuizQ { q: string; opts: string[]; a: number }
interface ExamSection { name: string; total_marks: number; questions: { q: string; marks: number }[] }
type Mode = 'learn' | 'quiz' | 'exam' | 'lab' | 'scenario';
type QuizPhase = 'idle' | 'loading' | 'form' | 'grading' | 'done';
type ExamPhase = 'idle' | 'loading' | 'form' | 'grading' | 'done';

const MODES: { id: Mode; label: string; emoji: string }[] = [
  { id: 'learn',    label: 'LEARN',    emoji: '📖' },
  { id: 'quiz',     label: 'QUIZ',     emoji: '❓' },
  { id: 'lab',      label: 'LAB',      emoji: '🧪' },
  { id: 'scenario', label: 'SCENARIO', emoji: '🏢' },
  { id: 'exam',     label: 'EXAM',     emoji: '📝' },
];

// ── Selective context extraction ──────────────────────────────────────────────
// Finds the section of the study note relevant to the current topic instead of
// blindly sending the first 3000 chars (which is always Chapter 1 regardless
// of what the student is actually studying).
//
// Strategy:
//  1. Search for topic.source_section (the exact heading from the note)
//  2. Fall back to topic.title if heading not found
//  3. Extract up to 4000 chars starting just before the match
//  4. If the section is short, extend into the next section
//  5. Fall back to first 4000 chars if nothing matched
//
function extractTopicContext(
  fullNote: string,
  topicName?: string | null,
  sourceSection?: string | null
): string {
  const MAX = 4000;

  if (!topicName && !sourceSection) return fullNote.slice(0, MAX);

  const lower = fullNote.toLowerCase();
  const searchTerms = [sourceSection, topicName].filter(Boolean) as string[];

  for (const term of searchTerms) {
    const idx = lower.indexOf(term.toLowerCase());
    if (idx === -1) continue;

    // Go back up to 300 chars to include the section heading itself
    const start = Math.max(0, idx - 300);

    // Find the next major heading after our match to bound the section
    const afterMatch = fullNote.slice(idx + term.length);
    // Headings in our notes: ALL CAPS lines or separator lines (═══)
    const nextHeading = afterMatch.search(/\n[A-Z][A-Z ,]{8,}\n|\n[0-9]+\.[0-9]+ [A-Z]|\n═{10,}/);
    const sectionLength = nextHeading !== -1 && nextHeading < MAX
      ? nextHeading + term.length
      : MAX;

    const extracted = fullNote.slice(start, Math.min(start + sectionLength + 300, fullNote.length));

    // If we got a meaningful chunk, return it; otherwise keep searching
    if (extracted.trim().length >= 200) return extracted;
  }

  // Fallback: beginning of note
  return fullNote.slice(0, MAX);
}

// ─── Main Component ───────────────────────────────────────────
export default function TutorPage() {
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const { courseId } = useParams<{ courseId?: string }>();

  // ── Learner profile (personalisation) ────────────────────
  const { profileContext, maybeUpdateProfile } = useLearnerProfile(user?.id);

  // Tutor profile state
  const [tutorProfile, setTutorProfile] = useState<TutorProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const [screen, setScreen] = useState<'loading' | 'onboard' | 'assess' | 'app'>('loading');

  const [selCareer, setSelCareer] = useState<string>('');
  const [questions] = useState(() => prepQuestions());
  const [qIdx, setQIdx] = useState(0);
  const [answers, setAnswers] = useState<number[]>([]);

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [topic, setTopic] = useState<TopicItem | null>(null);
  const [mode, setMode] = useState<Mode>('learn');
  const [messages, setMessages] = useState<Msg[]>([]);
  const [streamingContent, setStreamingContent] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const [courseContext, setCourseContext] = useState<string | undefined>();
  const [dbTopics, setDbTopics] = useState<{ id: string; name: string; slug: string; description: string | null; source_section: string | null; topic_order: number }[]>([]);
  const [summarising, setSummarising] = useState(false);
  const [aiUsage, setAiUsage] = useState<AIUsage | null>(null);
  const [awaitingConfirmation, setAwaitingConfirmation] = useState(false);
  const [nextBlockName,        setNextBlockName]        = useState<string | null>(null);

  const [quizPhase, setQuizPhase] = useState<QuizPhase>('idle');
  const [quizQs, setQuizQs] = useState<QuizQ[]>([]);
  const [quizAns, setQuizAns] = useState<Record<number, number>>({});
  const [quizResult, setQuizResult] = useState<{ score: number; results: { q: string; correct: string; chosen: string; is_correct: boolean; explanation: string }[]; weak_areas: string[]; overall_feedback: string } | null>(null);

  const [examPhase, setExamPhase] = useState<ExamPhase>('idle');
  const [examSecs, setExamSecs] = useState<ExamSection[]>([]);
  const [examAns, setExamAns] = useState<Record<string, string>>({});
  const [examResult, setExamResult] = useState<{ score: number; grade: string; overall_feedback: string; sections: { name: string; marks_awarded: number; marks_total: number; feedback: string }[]; improvement: string[] } | null>(null);
  const [examTimer, setExamTimer] = useState(2700);
  const [timerOn, setTimerOn] = useState(false);
  const [examQIdx, setExamQIdx] = useState(0);

  const msgsEnd = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const sidebarScrollRef = useRef<HTMLDivElement>(null);
  const topicBtnRefs     = useRef<Record<string, HTMLButtonElement | null>>({});
  // ── In-memory conversation cache — keyed by "topicId:mode" ──
  // Survives topic switches within a session; cleared on page reload.
  const convCache = useRef<Map<string, Msg[]>>(new Map());

  const career = CAREERS.find(c => c.id === (tutorProfile?.career_path ?? ''));
  const level = tutorProfile?.tutor_level ?? 1;
  const weakAreas = tutorProfile?.weak_areas ?? [];

  useEffect(() => {
    if (!authLoading && !user) navigate('/login');
  }, [user, authLoading, navigate]);

  // Seed tutorProfile from the already-loaded user object — no extra DB fetch.
  // auth-context loads profiles with select(*) which includes career_path,
  // tutor_level, and weak_areas, so they're available immediately.
  useEffect(() => {
    if (!user) return;
    const p: TutorProfile = {
      career_path: user.career_path ?? null,
      tutor_level: user.tutor_level ?? 1,
      weak_areas: user.weak_areas ?? [],
    };
    setTutorProfile(p);
    setProfileLoading(false);
    if (!p.career_path && !courseId) setScreen('onboard');
    else if (!p.tutor_level && !courseId) setScreen('assess');
    else {
      setScreen('app');
      // Auto-resume last-accessed topic for this user
      const lastId = localStorage.getItem(`lastTopic_${user.id}`);
      if (lastId) {
        const allTopics = DOMAINS.flatMap(d => d.topics);
        const last = allTopics.find(t => t.id === lastId);
        if (last) {
          // Defer so 'app' screen renders before selectTopic fires
          setTimeout(() => selectTopic(last), 0);
        }
      }
    }
  }, [user]);

  useEffect(() => {
    if (!courseId) return;
    (async () => {
      const [noteRes, topicsRes] = await Promise.all([
        supabase.from('study_notes').select('content').eq('course_id', courseId).maybeSingle(),
        supabase.from('course_topics').select('*').eq('course_id', courseId).order('topic_order'),
      ]);
      if (noteRes.data?.content) setCourseContext(noteRes.data.content);
      if (topicsRes.data?.length) setDbTopics(topicsRes.data);
    })();
  }, [courseId]);

  useEffect(() => {
    if (!timerOn) return;
    const t = setInterval(() => {
      setExamTimer(prev => {
        if (prev <= 1) { clearInterval(t); setTimerOn(false); submitExam(); return 0; }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [timerOn]);

  useEffect(() => { msgsEnd.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages, loading]);

  // ── Scroll sidebar to active topic whenever it changes ───────────────────────
  useEffect(() => {
    if (!topic) return;
    setTimeout(() => {
      const btn = topicBtnRefs.current[topic.id];
      const sidebar = sidebarScrollRef.current;
      if (btn && sidebar) {
        sidebar.scrollTo({ top: btn.offsetTop - sidebar.clientHeight / 3, behavior: 'smooth' });
      }
    }, 150);
  }, [topic?.id]);

  const saveConversation = useCallback(async (msgs: Msg[]) => {
    if (!user || !topic) return;
    // Keep cache in sync so the next topic switch reads fresh data instantly
    convCache.current.set(`${topic.id}:${mode}`, msgs);
    await supabase.from('conversations').upsert(
      { user_id: user.id, topic_id: topic.id, mode, messages: msgs as unknown as Record<string, unknown>[], updated_at: new Date().toISOString() },
      { onConflict: 'user_id,topic_id,mode' }
    );
  }, [user, topic, mode]);

  // ── Context rot prevention ─────────────────────────────────
  const maybeCondense = useCallback(async (msgs: Msg[], sys: string): Promise<Msg[]> => {
    if (msgs.length < SUMMARY_TRIGGER) return msgs;
    setSummarising(true);
    const tok = await getToken();
    const condensed = await summariseHistory(sys, msgs, tok);
    setSummarising(false);
    return condensed;
  }, []);

  const loadConversation = useCallback(async (topicId: string, m: Mode): Promise<Msg[]> => {
    if (!user) return [];
    const key = `${topicId}:${m}`;
    // Return from cache instantly if available
    if (convCache.current.has(key)) return convCache.current.get(key)!;
    const { data } = await supabase
      .from('conversations').select('messages')
      .eq('user_id', user.id).eq('topic_id', topicId).eq('mode', m)
      .maybeSingle();
    const msgs = (data?.messages as unknown as Msg[]) ?? [];
    convCache.current.set(key, msgs);
    return msgs;
  }, [user]);

  const selectTopic = async (t: TopicItem) => {
    setTopic(t);
    setSidebarOpen(false);
    // Persist last-accessed topic so the career card can resume it
    if (user) localStorage.setItem(`lastTopic_${user.id}`, t.id);
    setQuizPhase('idle'); setQuizQs([]); setQuizAns({}); setQuizResult(null);
    setExamPhase('idle'); setExamSecs([]); setExamAns({}); setExamResult(null);
    setTimerOn(false); setExamTimer(2700); setExamQIdx(0);

    const key = `${t.id}:${mode}`;

    // If cache hit — show messages instantly, no loading state
    if (convCache.current.has(key)) {
      const cached = convCache.current.get(key)!;
      setMessages(cached);
      setStarted(cached.length > 0);
      return;
    }

    // Cache miss — show UI immediately with empty state, load in background
    setMessages([]);
    setStarted(false);
    setAwaitingConfirmation(false); setNextBlockName(null);

    const saved = await loadConversation(t.id, mode);
    // Only apply if the user hasn't switched to another topic while we were loading
    setTopic(prev => {
      if (prev?.id === t.id) {
        if (saved.length) { setMessages(saved); setStarted(true); }
      }
      return prev;
    });
  };

  const startSession = async () => {
    if (!topic) return;
    setError(null);
    if (mode === 'quiz') {
      setQuizPhase('loading'); setLoading(true);
      try {
        const sys = buildPrompt(career, level, topic, weakAreas, 'quiz', courseContext, profileContext);
        const raw = await callAI(sys, [{ role: 'user', content: `Generate 10 quiz questions on "${topic.title}". Return ONLY the JSON array.` }], setAiUsage);
        const parsed: QuizQ[] = JSON.parse(raw.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim());
        setQuizQs(parsed); setQuizAns({}); setQuizPhase('form'); setStarted(true);
      } catch (e) { setError('Quiz generation failed: ' + (e as Error).message); setQuizPhase('idle'); }
      setLoading(false); return;
    }
    if (mode === 'exam') {
      setExamPhase('loading'); setLoading(true);
      try {
        const sys = buildPrompt(career, level, topic, weakAreas, 'exam', courseContext, profileContext);
        const raw = await callAI(sys, [{ role: 'user', content: 'Generate exam JSON now.' }], setAiUsage);
        const parsed = JSON.parse(raw.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim());
        setExamSecs(parsed.sections ?? []); setExamAns({}); setExamPhase('form');
        setExamTimer(2700); setTimerOn(true); setStarted(true); setExamQIdx(0);
      } catch (e) { setError('Exam generation failed: ' + (e as Error).message); setExamPhase('idle'); }
      setLoading(false); return;
    }
    setLoading(true); setStarted(true);
    try {
      const sys = buildPrompt(career, level, topic, weakAreas, mode, courseContext, profileContext);
      const intro = mode === 'learn'
        ? `Introduce "${topic.title}" to a ${['', 'beginner', 'intermediate', 'advanced', 'expert'][level]} ${career?.title ?? 'cybersecurity'} student. Start with the big picture then dive in.`
        : mode === 'lab' ? `Give me the first lab task for "${topic.title}". Tell me exactly what command to run and why.`
        : `Present a realistic client scenario for "${topic.title}" relevant to ${career?.title ?? 'a cybersecurity professional'}.`;
      const reply = await callAI(sys, [{ role: 'user', content: intro }], undefined, 'system');
      const gate = mode === 'learn' ? parseBlockGate(reply) : { reply, awaitingConfirmation: false, nextBlock: null };
      const msgs: Msg[] = [{ role: 'assistant', content: gate.reply }];
      setMessages(msgs);
      setAwaitingConfirmation(gate.awaitingConfirmation);
      setNextBlockName(gate.nextBlock);
      await saveConversation(msgs);
    } catch (e) { setError((e as Error).message); }
    setLoading(false);
  };

  const send = async () => {
    if (!input.trim() || !topic) return;
    const txt = input.trim();
    setInput('');
    if (taRef.current) taRef.current.style.height = 'auto';

    if (/^quiz\s*me/i.test(txt)) { await switchMode('quiz'); return; }
    if (/^lab$/i.test(txt)) { await switchMode('lab'); return; }
    if (/^scenario$/i.test(txt)) { await switchMode('scenario'); return; }
    if (/^exam$/i.test(txt)) { await switchMode('exam'); return; }

    let updated: Msg[] = [...messages, { role: 'user', content: txt }];
    setMessages(updated);
    setLoading(true); setError(null);
    try {
      const sys = buildPrompt(career, level, topic, weakAreas, mode, courseContext, profileContext);
      // ── Condense if history is growing too long ────────────
      const condensed = await maybeCondense(updated, sys);
      if (condensed.length !== updated.length) {
        updated = condensed;
        setMessages(condensed);
      }
      setStreamingContent('');
      const reply = await callAIStream(sys, condensed, (partial) => {
        setStreamingContent(partial);
      }, setAiUsage);
      setStreamingContent(null);
      const gate = mode === 'learn' ? parseBlockGate(reply) : { reply, awaitingConfirmation: false, nextBlock: null, allDone: false };
      const final: Msg[] = [...condensed, { role: 'assistant', content: gate.reply }];
      setMessages(final);
      setAwaitingConfirmation(gate.awaitingConfirmation);
      setNextBlockName(gate.nextBlock);
      await saveConversation(final);
      // ── Silently update learner profile in background ──────
      const tok = await getToken();
      maybeUpdateProfile(final.filter(m => !m.isSummary), tok);
    } catch (e) { setError((e as Error).message); }
    setLoading(false);
  };

  const switchMode = async (m: Mode) => {
    setMode(m);
    setAwaitingConfirmation(false); setNextBlockName(null);
    setQuizPhase('idle'); setQuizQs([]); setQuizAns({}); setQuizResult(null);
    setExamPhase('idle'); setExamSecs([]); setExamAns({}); setExamResult(null);
    setTimerOn(false); setExamTimer(2700);
    if (!topic) return;

    const key = `${topic.id}:${m}`;
    if (convCache.current.has(key)) {
      const cached = convCache.current.get(key)!;
      setMessages(cached);
      setStarted(cached.length > 0);
      return;
    }
    // Not cached yet — show empty UI instantly, load in background
    setMessages([]); setStarted(false);
    const saved = await loadConversation(topic.id, m);
    if (saved.length) { setMessages(saved); setStarted(true); }
  };

  const submitQuiz = async () => {
    setQuizPhase('grading'); setLoading(true);
    try {
      const sys = buildPrompt(career, level, topic, weakAreas, 'learn', courseContext, profileContext);
      const answersText = quizQs.map((q, i) => `Q${i + 1}: ${q.q}\nChosen: ${q.opts[quizAns[i] ?? -1] ?? 'Not answered'}\nCorrect: ${q.opts[q.a]}`).join('\n\n');
      const raw = await callAI(sys, [{ role: 'user', content: `Grade these quiz answers. Return ONLY raw JSON: {"score":N,"results":[{"q":"...","chosen":"...","correct":"...","is_correct":true/false,"explanation":"..."}],"weak_areas":["..."],"overall_feedback":"..."}\n\nAnswers:\n${answersText}` }], setAiUsage);
      const parsed = JSON.parse(raw.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim());
      setQuizResult(parsed);
      if (user && topic) {
        await supabase.from('quiz_results').insert({ user_id: user.id, topic_id: topic.id, score: parsed.score, total: quizQs.length, weak_areas: parsed.weak_areas ?? [], answers_json: parsed.results as unknown as Record<string, unknown>[] });
        const merged = [...new Set([...weakAreas, ...(parsed.weak_areas ?? [])])].slice(0, 10);
        // Level-up if score clears the threshold for next level (never downgrade)
        const pct = (parsed.score / quizQs.length) * 100;
        const thresholds: Record<number, number> = { 1: 70, 2: 75, 3: 80 };
        const newLevel = level < 4 && pct >= (thresholds[level] ?? 100) ? level + 1 : level;
        const updates: Record<string, unknown> = { weak_areas: merged };
        if (newLevel > level) updates.tutor_level = newLevel;
        await supabase.from('profiles').update(updates).eq('id', user.id);
        setTutorProfile(p => p ? { ...p, weak_areas: merged, tutor_level: newLevel } : p);
      }
      setQuizPhase('done');
    } catch (e) { setError('Grading failed: ' + (e as Error).message); setQuizPhase('form'); }
    setLoading(false);
  };

  const submitExam = async () => {
    setTimerOn(false); setExamPhase('grading'); setLoading(true);
    try {
      const sys = buildPrompt(career, level, topic, weakAreas, 'learn', courseContext, profileContext);
      const answersText = examSecs.map((sec, si) =>
        `${sec.name}:\n` + sec.questions.map((q, qi) => `Q${qi + 1} [${q.marks}m]: ${q.q}\nAnswer: ${examAns[`${si}_${qi}`] ?? '(no answer)'}`).join('\n\n')
      ).join('\n\n---\n\n');
      const raw = await callAI(sys, [{ role: 'user', content: `Mark this exam. Return ONLY raw JSON: {"score":N,"grade":"A/B/C/D/F","overall_feedback":"...","sections":[{"name":"...","marks_awarded":N,"marks_total":N,"feedback":"..."}],"improvement":["...]}\n\nExam answers:\n${answersText}` }], setAiUsage);
      const parsed = JSON.parse(raw.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim());
      setExamResult(parsed);
      if (user && topic) {
        await supabase.from('exam_results').insert({ user_id: user.id, topic_id: topic.id, score: parsed.score, total: 45, grade: parsed.grade, feedback_json: parsed.sections as unknown as Record<string, unknown>[] });
        // Level-up if exam score clears threshold (exam total = 45 marks)
        const pct = (parsed.score / 45) * 100;
        const thresholds: Record<number, number> = { 1: 70, 2: 75, 3: 80 };
        const newLevel = level < 4 && pct >= (thresholds[level] ?? 100) ? level + 1 : level;
        if (newLevel > level) {
          await supabase.from('profiles').update({ tutor_level: newLevel }).eq('id', user.id);
          setTutorProfile(p => p ? { ...p, tutor_level: newLevel } : p);
        }
      }
      setExamPhase('done');
    } catch (e) { setError('Marking failed: ' + (e as Error).message); setExamPhase('form'); }
    setLoading(false);
  };

  const saveCareer = async () => {
    if (!selCareer || !user) return;
    await supabase.from('profiles').update({ career_path: selCareer }).eq('id', user.id);
    setTutorProfile(p => p ? { ...p, career_path: selCareer } : { career_path: selCareer, tutor_level: 0, weak_areas: [] });
    setScreen('assess');
  };

  const handleAnswer = async (optIdx: number) => {
    const newAnswers = [...answers, optIdx];
    if (qIdx < questions.length - 1) { setAnswers(newAnswers); setQIdx(qIdx + 1); }
    else {
      const score = newAnswers.filter((a, i) => a === questions[i].a).length;
      const lvl = score >= 12 ? 4 : score >= 8 ? 3 : score >= 5 ? 2 : 1;
      if (user) { await supabase.from('profiles').update({ tutor_level: lvl }).eq('id', user.id); setTutorProfile(p => p ? { ...p, tutor_level: lvl } : null); }
      setScreen('app');
    }
  };

  if (authLoading || profileLoading) {
    return <div className="min-h-screen flex items-center justify-center bg-background"><div className="flex gap-1.5"><span className="dot-pulse" /><span className="dot-pulse" /><span className="dot-pulse" /></div></div>;
  }

  if (screen === 'onboard') {
    return (
      <div className="min-h-screen bg-background cyber-grid-bg overflow-y-auto">
        <div className="container mx-auto px-4 py-12 max-w-2xl">
          <div className="text-center mb-10">
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full border border-primary/30 bg-primary/5 font-mono text-xs text-primary mb-6">⚡ CyberWiki AI Tutor</div>
            <h1 className="text-3xl font-bold text-foreground mb-3">Choose Your Career Path</h1>
            <p className="text-muted-foreground text-sm">Your learning is personalised to your goal. You can change this later.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-8">
            {CAREERS.map(c => (
              <button key={c.id} onClick={() => setSelCareer(c.id)}
                className={`p-4 rounded-xl border text-left transition-all ${selCareer === c.id ? 'border-primary bg-primary/8 shadow-[0_0_16px_hsl(145_80%_44%/0.15)]' : 'border-border bg-card hover:border-primary/40'}`}>
                <div className="text-2xl mb-2">{c.emoji}</div>
                <div className="font-semibold text-foreground text-sm mb-1">{c.title}</div>
                <div className="font-mono text-xs text-primary/80">{c.salaryNGN}</div>
              </button>
            ))}
          </div>
          {selCareer && (() => { const c = CAREERS.find(x => x.id === selCareer)!; return (
            <div className="card-cyber p-5 mb-6">
              <div className="font-semibold text-foreground mb-2">{c.emoji} {c.title}</div>
              <p className="text-sm text-muted-foreground mb-3">{c.standOut}</p>
              <div className="flex flex-wrap gap-2">{c.certs.map(cert => <span key={cert} className="badge-code">{cert}</span>)}</div>
            </div>
          ); })()}
          <button onClick={saveCareer} disabled={!selCareer} className="w-full py-4 rounded-xl bg-primary text-primary-foreground font-semibold text-sm hover:bg-primary/90 transition-colors disabled:opacity-30 min-h-[52px]">Continue →</button>
        </div>
      </div>
    );
  }

  if (screen === 'assess') {
    const q = questions[qIdx];
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center px-4">
        <div className="w-full max-w-lg">
          <p className="font-mono text-xs text-muted-foreground text-center mb-2">PLACEMENT TEST — QUESTION {qIdx + 1} OF {questions.length}</p>
          <div className="h-1 bg-border rounded-full mb-8 overflow-hidden"><div className="h-full bg-primary rounded-full transition-all" style={{ width: `${(qIdx / questions.length) * 100}%` }} /></div>
          <h2 className="text-lg font-semibold text-foreground mb-6 leading-relaxed">{q.q}</h2>
          <div className="flex flex-col gap-3">
            {q.opts.map((opt, i) => (
              <button key={i} onClick={() => handleAnswer(i)} className="w-full text-left px-5 py-4 rounded-xl border border-border bg-card text-sm text-foreground hover:border-primary hover:bg-primary/5 transition-all min-h-[56px] font-medium">{opt}</button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const flatExamQs = examSecs.flatMap((sec, si) => sec.questions.map((q, qi) => ({ ...q, si, qi, secName: sec.name })));
  const curExamQ = flatExamQs[examQIdx];
  const examAnswered = Object.values(examAns).filter(v => v.trim()).length;

  return (
    <div className="flex flex-col h-screen bg-background overflow-hidden">
      <Header />
      <div className="flex flex-1 overflow-hidden relative">
        {sidebarOpen && <div className="fixed inset-0 bg-black/60 z-20 md:hidden backdrop-blur-sm" onClick={() => setSidebarOpen(false)} />}

        {/* Sidebar */}
        <aside className={`fixed md:relative top-0 left-0 bottom-0 w-72 z-30 md:z-auto bg-sidebar border-r border-border flex flex-col overflow-hidden transition-transform duration-250 ${sidebarOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}`}>
          <div className="flex items-center justify-between px-4 py-3 border-b border-border flex-shrink-0">
            <div>
              <div className="font-share-tech text-xs text-primary tracking-widest">CYBERMENTOR</div>
              <div className="text-xs text-muted-foreground mt-0.5">{career?.emoji} {career?.title ?? 'Select career'}</div>
            </div>
            <button onClick={() => setSidebarOpen(false)} className="md:hidden p-1.5 rounded-lg hover:bg-secondary text-muted-foreground"><X className="h-4 w-4" /></button>
          </div>
          {career && (
            <div className="mx-3 my-2 p-3 rounded-lg bg-primary/5 border border-primary/15 flex-shrink-0">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs text-primary">Level {level}</span>
                <span className="font-mono text-xs text-muted-foreground">{['', 'Beginner', 'Intermediate', 'Advanced', 'Expert'][level]}</span>
              </div>
              <button onClick={() => setScreen('onboard')} className="mt-1.5 text-xs text-muted-foreground hover:text-primary transition-colors font-mono">Change path →</button>
            </div>
          )}
          <div ref={sidebarScrollRef} className="flex-1 overflow-y-auto scrollbar-thin py-1">
            {courseId && dbTopics.length > 0 ? (
              // Course-specific mode: show DB-extracted topics from the study note
              <div>
                <div className="px-4 py-2 text-[10px] font-mono tracking-widest text-muted-foreground/70 uppercase border-t border-border mt-1">Course Topics</div>
                {dbTopics.map(t => {
                  const topicItem: TopicItem = { id: t.slug, title: t.name, diff: 2, source_section: t.source_section ?? undefined };
                  return (
                    <button key={t.slug} ref={el => { topicBtnRefs.current[topicItem.id] = el; }} onClick={() => selectTopic(topicItem)}
                      className={`w-full flex items-center gap-3 px-4 py-2.5 text-left transition-colors min-h-[40px] relative ${topic?.id === t.slug ? 'bg-primary/8 text-primary' : 'text-muted-foreground hover:bg-secondary/50 hover:text-foreground'}`}>
                      {topic?.id === t.slug && <span className="absolute left-0 top-0 bottom-0 w-0.5 bg-primary" />}
                      <span className="text-sm flex-1 truncate">{t.name}</span>
                      {t.description && <span className="text-[10px] text-muted-foreground/50 hidden md:block max-w-[80px] truncate">{t.description}</span>}
                    </button>
                  );
                })}
              </div>
            ) : courseId && dbTopics.length === 0 ? (
              // courseId present but topics not extracted yet
              <div className="px-4 py-6 text-center">
                <p className="text-xs text-muted-foreground font-mono">No topics extracted yet.</p>
                <p className="text-xs text-muted-foreground/60 mt-1">Generate a study note first — topics are extracted automatically.</p>
              </div>
            ) : (
              // General mode: show static domain-based topics
              DOMAINS.map(domain => (
                <div key={domain.name}>
                  <div className="px-4 py-2 text-[10px] font-mono tracking-widest text-muted-foreground/70 uppercase border-t border-border mt-1">{domain.name}</div>
                  {domain.topics.map(t => (
                    <button key={t.id} ref={el => { topicBtnRefs.current[t.id] = el; }} onClick={() => selectTopic(t)}
                      className={`w-full flex items-center gap-3 px-4 py-2.5 text-left transition-colors min-h-[40px] relative ${topic?.id === t.id ? 'bg-primary/8 text-primary' : 'text-muted-foreground hover:bg-secondary/50 hover:text-foreground'}`}>
                      {topic?.id === t.id && <span className="absolute left-0 top-0 bottom-0 w-0.5 bg-primary" />}
                      <span className="text-sm flex-1 truncate">{t.title}</span>
                      <span className="flex gap-0.5 flex-shrink-0">{[1,2,3,4,5].map(i => <span key={i} className={`w-1 h-1 rounded-sm ${i <= t.diff ? 'bg-primary' : 'bg-border'}`} />)}</span>
                    </button>
                  ))}
                </div>
              ))
            )}
          </div>
          <div className="px-3 py-3 border-t border-border flex-shrink-0">
            <Link to="/contribute" className="flex items-center gap-2 text-xs text-muted-foreground hover:text-primary transition-colors"><span>📝</span> Contribute course notes</Link>
          </div>
        </aside>

        {/* Main */}
        <main className="flex-1 flex flex-col overflow-hidden min-w-0">
          <div className="flex items-center gap-2 px-3 py-2.5 border-b border-border bg-card/50 flex-shrink-0 flex-wrap">
            <button onClick={() => setSidebarOpen(true)} className="md:hidden p-2 rounded-lg border border-border text-muted-foreground hover:text-foreground min-w-[36px] min-h-[36px] flex items-center justify-center"><Menu className="h-4 w-4" /></button>
            <span className="font-semibold text-foreground text-sm flex-1 min-w-0 truncate">{topic?.title ?? 'Select a topic'}</span>
            {topic?.thmUrl && <a href={topic.thmUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-primary/30 bg-primary/5 text-primary text-xs font-mono hover:bg-primary/10 transition-colors">🔬 TryHackMe <ExternalLink className="h-3 w-3" /></a>}
            {started && mode !== 'quiz' && mode !== 'exam' && <button onClick={() => { setMessages([]); setStarted(false); }} className="p-1.5 rounded-lg text-muted-foreground hover:text-primary transition-colors" title="Reset"><RotateCcw className="h-3.5 w-3.5" /></button>}
          </div>
          <div className="flex items-center gap-1.5 px-3 py-2 border-b border-border flex-shrink-0 overflow-x-auto">
            {MODES.map(m => (
              <button key={m.id} onClick={() => switchMode(m.id)}
                className={`flex items-center gap-1.5 px-3.5 py-1 rounded-full text-[11px] font-mono font-semibold tracking-wider uppercase transition-all flex-shrink-0 min-h-[30px] ${mode === m.id ? 'bg-gold text-black shadow-sm' : 'border border-border text-muted-foreground hover:border-gold/40 hover:text-foreground'}`}>
                <span className="text-[12px]">{m.emoji}</span> {m.label}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-hidden flex flex-col min-h-0">
            {/* Quiz form */}
            {mode === 'quiz' && quizPhase === 'form' && (
              <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
                <div className="flex justify-between text-xs font-mono text-muted-foreground px-1"><span>{Object.keys(quizAns).length}/{quizQs.length} answered</span><span>{topic?.title}</span></div>
                {quizQs.map((q, qi) => (
                  <div key={qi} className="card-cyber p-5">
                    <div className="font-mono text-[10px] text-muted-foreground mb-3 tracking-wider">QUESTION {qi + 1} OF {quizQs.length}</div>
                    <p className="font-semibold text-foreground text-sm mb-4 leading-relaxed">{q.q}</p>
                    <div className="flex flex-col gap-2">
                      {q.opts.map((opt, oi) => (
                        <button key={oi} onClick={() => setQuizAns(a => ({ ...a, [qi]: oi }))}
                          className={`flex items-center gap-3 px-4 py-3 rounded-xl border text-sm text-left transition-all min-h-[48px] ${quizAns[qi] === oi ? 'border-primary bg-primary/8 text-primary font-medium' : 'border-border bg-secondary/30 text-foreground hover:border-primary/40'}`}>
                          <span className={`w-4 h-4 rounded-full border-2 flex-shrink-0 ${quizAns[qi] === oi ? 'border-primary bg-primary' : 'border-muted-foreground'}`} />
                          {String.fromCharCode(65 + oi)}. {opt}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
                <button onClick={submitQuiz} disabled={loading || Object.keys(quizAns).length < quizQs.length} className="w-full py-4 rounded-xl bg-primary text-primary-foreground font-semibold text-sm disabled:opacity-30 min-h-[52px]">{loading ? 'Grading...' : '✓ Submit All Answers'}</button>
              </div>
            )}

            {/* Quiz result */}
            {mode === 'quiz' && quizPhase === 'done' && quizResult && (
              <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
                <div className="card-cyber p-8 text-center">
                  <div className="font-mono text-6xl font-bold text-primary mb-2">{quizResult.score}/{quizQs.length}</div>
                  <div className="text-muted-foreground text-sm">{quizResult.score >= 8 ? '🔥 Excellent!' : quizResult.score >= 6 ? '✅ Good work' : '💡 Keep going'}</div>
                </div>
                {quizResult.overall_feedback && <div className="card-cyber p-4 text-sm text-foreground leading-7">{quizResult.overall_feedback}</div>}
                {quizResult.results.map((r, i) => (
                  <div key={i} className={`card-cyber p-4 border-l-2 ${r.is_correct ? 'border-l-primary' : 'border-l-destructive'}`}>
                    <div className="font-semibold text-sm text-foreground mb-2">{r.is_correct ? '✅' : '❌'} {r.q}</div>
                    {!r.is_correct && <div className="text-xs font-mono text-destructive mb-1">You: {r.chosen}</div>}
                    <div className="text-xs font-mono text-primary mb-2">Answer: {r.correct}</div>
                    <div className="text-xs text-muted-foreground leading-relaxed border-t border-border pt-2">{r.explanation}</div>
                  </div>
                ))}
                <button onClick={() => { setQuizPhase('idle'); setQuizQs([]); setQuizAns({}); setQuizResult(null); setStarted(false); }} className="w-full py-3 rounded-xl border border-primary text-primary text-sm font-semibold mb-4">↺ Take Another Quiz</button>
              </div>
            )}

            {/* Exam loading/grading */}
            {mode === 'exam' && (examPhase === 'loading' || examPhase === 'grading') && (
              <div className="flex-1 flex items-center justify-center">
                <div className="text-center">
                  <div className="flex gap-1.5 justify-center mb-3"><span className="dot-pulse" /><span className="dot-pulse" /><span className="dot-pulse" /></div>
                  <p className="text-sm text-muted-foreground font-mono">{examPhase === 'loading' ? 'Generating exam...' : 'Marking your answers...'}</p>
                </div>
              </div>
            )}

            {/* Exam form */}
            {mode === 'exam' && examPhase === 'form' && curExamQ && (
              <div className="flex-1 flex flex-col overflow-hidden">
                <div className="flex items-center gap-3 px-4 py-2.5 border-b border-border bg-card/50 flex-shrink-0 font-mono text-sm">
                  <span className="text-muted-foreground">⏱</span>
                  <span className={`font-bold ${examTimer < 300 ? 'text-destructive' : examTimer < 600 ? 'text-orange-400' : 'text-primary'}`}>{String(Math.floor(examTimer / 60)).padStart(2, '0')}:{String(examTimer % 60).padStart(2, '0')}</span>
                  <span className="flex-1" />
                  <span className="text-xs text-muted-foreground">{examAnswered}/{flatExamQs.length} answered</span>
                </div>
                <div className="h-0.5 bg-border flex-shrink-0"><div className="h-full bg-primary transition-all" style={{ width: `${((examQIdx + 1) / flatExamQs.length) * 100}%` }} /></div>
                <div className="flex-1 overflow-hidden flex flex-col p-4 gap-3 min-h-0">
                  <div className="card-cyber p-5 flex flex-col gap-3 flex-1 min-h-0">
                    <div className="flex justify-between font-mono text-[10px] text-primary tracking-wider"><span>{curExamQ.secName}</span><span>Q {examQIdx + 1} / {flatExamQs.length}</span></div>
                    <p className="font-semibold text-foreground text-sm leading-relaxed">{curExamQ.q}</p>
                    <div className="font-mono text-xs text-primary/70">[{curExamQ.marks} mark{curExamQ.marks > 1 ? 's' : ''}]</div>
                    <textarea autoFocus className="flex-1 min-h-[120px] w-full bg-black/30 border border-border rounded-xl px-4 py-3 text-sm text-foreground resize-none outline-none focus:border-primary/50 transition-colors" placeholder="Your answer..."
                      value={examAns[`${curExamQ.si}_${curExamQ.qi}`] ?? ''}
                      onChange={e => setExamAns(a => ({ ...a, [`${curExamQ.si}_${curExamQ.qi}`]: e.target.value }))} />
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <button onClick={() => setExamQIdx(i => Math.max(0, i - 1))} disabled={examQIdx === 0} className="px-4 py-2.5 rounded-xl border border-border text-sm font-mono text-muted-foreground hover:border-primary hover:text-primary transition-all disabled:opacity-30 min-h-[44px]">← Prev</button>
                    <div className="flex-1 flex gap-1.5 flex-wrap justify-center">
                      {flatExamQs.map((_, i) => (
                        <button key={i} onClick={() => setExamQIdx(i)} className={`w-7 h-7 rounded-md text-xs font-mono transition-all ${i === examQIdx ? 'bg-primary text-primary-foreground' : examAns[`${flatExamQs[i].si}_${flatExamQs[i].qi}`]?.trim() ? 'bg-primary/20 border border-primary/40 text-primary' : 'bg-secondary border border-border text-muted-foreground'}`}>{i + 1}</button>
                      ))}
                    </div>
                    <button onClick={() => setExamQIdx(i => Math.min(flatExamQs.length - 1, i + 1))} disabled={examQIdx === flatExamQs.length - 1} className="px-4 py-2.5 rounded-xl border border-border text-sm font-mono text-muted-foreground hover:border-primary hover:text-primary disabled:opacity-30 min-h-[44px]">Next →</button>
                  </div>
                  {error && <ErrorCard raw={error} onDismiss={() => setError(null)} />}
                  <button onClick={submitExam} disabled={loading} className="w-full py-4 rounded-xl bg-primary text-primary-foreground font-semibold text-sm disabled:opacity-30 min-h-[52px] flex-shrink-0">{loading ? 'Marking...' : `✓ Submit Exam${examAnswered < flatExamQs.length ? ` (${examAnswered}/${flatExamQs.length})` : ''}`}</button>
                </div>
              </div>
            )}

            {/* Exam result */}
            {mode === 'exam' && examPhase === 'done' && examResult && (
              <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
                <div className="card-cyber p-8 text-center"><div className="font-mono text-7xl font-bold text-primary mb-1">{examResult.grade}</div><div className="font-mono text-2xl text-primary/70">{examResult.score}/45</div></div>
                {examResult.overall_feedback && <div className="card-cyber p-4 text-sm text-foreground leading-7">{examResult.overall_feedback}</div>}
                {examResult.sections.map((s, i) => <div key={i} className="card-cyber p-4"><div className="font-mono text-[10px] text-muted-foreground tracking-wider mb-1">{s.name}</div><div className="font-semibold text-foreground text-sm mb-2">{s.marks_awarded}/{s.marks_total} marks</div><div className="text-sm text-foreground/80 leading-7">{s.feedback}</div></div>)}
                <button onClick={() => { setExamPhase('idle'); setExamSecs([]); setExamAns({}); setExamResult(null); setStarted(false); }} className="w-full py-3 rounded-xl border border-primary text-primary text-sm font-semibold mb-4">↺ Take Another Exam</button>
              </div>
            )}

            {/* Quiz loading */}
            {mode === 'quiz' && (quizPhase === 'loading' || quizPhase === 'grading') && (
              <div className="flex-1 flex items-center justify-center"><div className="flex gap-1.5"><span className="dot-pulse" /><span className="dot-pulse" /><span className="dot-pulse" /></div></div>
            )}

            {/* Chat view */}
            {(mode === 'learn' || mode === 'lab' || mode === 'scenario' || (mode === 'quiz' && quizPhase === 'idle') || (mode === 'exam' && examPhase === 'idle')) && (
              <>
                <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4 min-h-0">
                  {!topic && (
                    <div className="flex-1 flex flex-col items-center justify-center text-center gap-4 py-12">
                      <div className="text-5xl">🛡️</div>
                      <div><h2 className="text-xl font-bold text-foreground mb-2">CyberMentor AI Tutor</h2><p className="text-sm text-muted-foreground max-w-xs">Select a topic from the sidebar to begin. Your progress saves automatically.</p></div>
                      <button onClick={() => setSidebarOpen(true)} className="md:hidden flex items-center gap-2 px-5 py-3 rounded-xl border border-primary/40 text-primary text-sm font-medium"><Menu className="h-4 w-4" /> Open Topics</button>
                    </div>
                  )}
                  {topic && !started && (
                    <div className="flex flex-col items-center justify-center py-12 gap-5 text-center">
                      <div className="text-4xl">{mode === 'learn' ? '📖' : mode === 'quiz' ? '❓' : mode === 'lab' ? '🧪' : '🏢'}</div>
                      <div>
                        <h2 className="font-bold text-xl text-foreground mb-1">{topic.title}</h2>
                        <p className="text-sm text-muted-foreground max-w-xs">
                          {mode === 'learn' && 'Guided teaching with depth, analogies, and real-world examples.'}
                          {mode === 'quiz' && '10 questions — answer all, then submit at once.'}
                          {mode === 'exam' && '45-mark exam with a 45-minute timer.'}
                          {mode === 'lab' && 'Hands-on. Run real commands and paste output here.'}
                          {mode === 'scenario' && 'Real client brief. Reason through architecture and security controls.'}
                        </p>
                      </div>
                      <button onClick={startSession} className="px-8 py-3.5 rounded-xl bg-primary text-primary-foreground font-semibold text-sm hover:bg-primary/90 min-h-[48px]">
                        {mode === 'exam' ? 'Generate Exam' : mode === 'quiz' ? 'Start Quiz' : 'Start →'}
                      </button>
                    </div>
                  )}
                  {messages.filter(m => !m.isSummary).map((m, i) => (
                    <div key={i} className={`flex gap-3 ${m.role === 'user' ? 'flex-row-reverse' : 'flex-row'} min-w-0`}>
                      <div className={`w-8 h-8 rounded-lg flex items-center justify-center text-sm flex-shrink-0 ${m.role === 'assistant' ? 'bg-primary/15 border border-primary/25 text-primary' : 'bg-secondary border border-border text-muted-foreground text-xs font-mono'}`}>
                        {m.role === 'assistant' ? 'AI' : user?.display_name?.charAt(0).toUpperCase() ?? 'U'}
                      </div>
                      {m.role === 'assistant' ? (
                        <div className="min-w-0 max-w-[85%] tutor-bubble-ai">
                          <SafeMarkdown content={stripAIThinking(m.content)} />
                        </div>
                      ) : (
                        <div className="min-w-0 max-w-[85%] tutor-bubble-user">
                          <p className="text-sm whitespace-pre-wrap">{m.content}</p>
                        </div>
                      )}
                    </div>
                  ))}
                  {streamingContent !== null && (
                    <div className="flex gap-3 flex-row min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-primary/15 border border-primary/25 flex items-center justify-center text-xs font-mono text-primary flex-shrink-0">AI</div>
                      <div className="min-w-0 max-w-[85%] tutor-bubble-ai">
                        <SafeMarkdown content={stripAIThinking(streamingContent) + '\u258c'} />
                      </div>
                    </div>
                  )}
                  {streamingContent === null && (loading || summarising) && <div className="flex gap-3"><div className="w-8 h-8 rounded-lg bg-primary/15 border border-primary/25 flex items-center justify-center text-xs font-mono text-primary flex-shrink-0">AI</div><div className="tutor-bubble-ai flex items-center gap-1.5"><span className="dot-pulse" /><span className="dot-pulse" /><span className="dot-pulse" /></div></div>}
                  {error && <ErrorCard raw={error} onRetry={() => setError(null)} onDismiss={() => setError(null)} />}
                  <div ref={msgsEnd} />
                </div>
                {started && mode !== 'quiz' && mode !== 'exam' && (
                  <div className="border-t border-border bg-card/50 p-3 flex-shrink-0">
                    {awaitingConfirmation && nextBlockName && mode === 'learn' && (
                      <button
                        onClick={async () => {
                          setAwaitingConfirmation(false);
                          setNextBlockName(null);
                          setInput(`Ready for ${nextBlockName}`);
                          setTimeout(() => send(), 0);
                        }}
                        className="w-full mb-2 px-4 py-2.5 rounded-xl border border-primary/40 bg-primary/10 text-primary text-sm font-semibold hover:bg-primary/20 transition-colors flex items-center justify-center gap-2"
                      >
                        Ready for {nextBlockName} →
                      </button>
                    )}
                    <div className="flex gap-2 items-end">
                      <textarea ref={taRef} rows={1} value={input}
                        placeholder={mode === 'lab' ? 'Paste your terminal output...' : mode === 'scenario' ? 'Your analysis...' : 'Answer or ask anything...'}
                        className="flex-1 min-w-0 bg-background border border-border rounded-xl px-3 py-3 text-sm text-foreground resize-none min-h-[46px] max-h-[120px] outline-none focus:border-primary/50 transition-colors"
                        onChange={e => { setInput(e.target.value); if (taRef.current) { taRef.current.style.height = 'auto'; taRef.current.style.height = Math.min(taRef.current.scrollHeight, 120) + 'px'; } }}
                        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
                      <button onClick={send} disabled={loading || !input.trim()} className="w-11 h-11 flex-shrink-0 bg-primary rounded-xl flex items-center justify-center hover:bg-primary/90 disabled:opacity-30"><Send className="h-4 w-4 text-primary-foreground" /></button>
                    </div>
                    <AIMessageCounter usage={aiUsage} tier={user?.tier} subscriptionExpiresAt={(user as Record<string, unknown> | null)?.subscription_expires_at as string | null} />
                    <p className="text-[11px] font-mono text-muted-foreground mt-1 px-1">ENTER = send &nbsp;·&nbsp; SHIFT+ENTER = new line</p>
                  </div>
                )}
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
