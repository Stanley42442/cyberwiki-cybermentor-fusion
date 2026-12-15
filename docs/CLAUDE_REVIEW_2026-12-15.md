# CyberWiki — 15 December 2026 Engineering Handoff for Claude

> **Purpose:** Give Claude a reliable, end-to-end account of today's CyberWiki work, the real failures and review findings, the changes made, the evidence available, and the work that must not be mistaken for complete. Please review this document together with `BUILD_SPEC.md` and the current branch diff. This is a handoff for critique, not an instruction to start Task C or deploy anything.

## 1. Repository and operating constraints

- Repository: `Stanley42442/cyberwiki-cybermentor-fusion`
- Working branch: `feat/ai-v2-complete`
- Code state reviewed for this handoff: `5f9e44a1746e9c3fa75bf9dad05cacfbb337d922` (`Record continuation duplication and accuracy fixes`).
- Handoff document commit: `1554d9fa6c7b6e0a9ebe607bcff757fc546f3175` (`docs: add Dec 15 engineering handoff for Claude review`), which is the current branch head after adding this file.
- The production branch is `main`; **do not merge to main**.
- **Do not deploy Supabase Edge Functions, run migrations, or make production changes.** The project instructions explicitly reserve these actions for the owner.
- No secrets, tokens, or environment values belong in this handoff.
- Task C (topic recap thread and resume behaviour) remains unstarted. The owner must review Task B before Task C begins.

The project is a Vite/React application using Supabase, with AI V2 lesson progression controlled by the client. Groq is the primary tutor provider; Gemini models are fallback providers. The endpoint can fall back to the legacy Gemini proxy if all V2 providers fail before producing a usable response.

## 2. What we were trying to achieve

The day's work continued the AI V2 lesson-flow implementation in `BUILD_SPEC.md`. The goal is a reliable university tutor that:

1. Teaches each subtopic in an adaptive plan of one, two, or three parts.
2. Does not repeat earlier parts or restart a lesson during continuation.
3. Asks checks only after teaching is complete, tests only taught material, and does not repeat checks.
4. Creates a separate chat thread for each subtopic and gives it only the relevant memory from sibling threads in the same parent topic.
5. Preserves lesson progress and pending navigation actions across refresh, failed requests, sign-out/sign-in, and another device.
6. Keeps progression, persistence, validation, retries, and navigation under client control; the model generates only the requested content.
7. Keeps the legacy AI path unchanged when `VITE_AI_V2` is disabled.

## 3. Work completed today

### 3.1 Task B: one thread per subtopic and topic-scoped memory

Task B implementation was already pushed earlier today. It reuses the existing `chat_threads` and `chat_memory` structures; it does not add a new storage system.

Main changes recorded in `BUILD_SPEC.md` section 5.3:

- `src/lib/chatMemory.ts`: added `earlierTopicMemory`. It loads summaries/facts only from sibling threads belonging to the same user, course, and parent topic. It excludes the active thread and caps the formatted context at 1,500 characters.
- `src/pages/CourseTutorPage.tsx`: entering a subtopic creates a named thread, switches conversation/progress keys to that thread, starts with a clean recent-message window, and supplies relevant earlier-topic memory. A neutral synthetic first user turn avoids sending an empty `contents` array to the tutor endpoint.
- `src/components/ChatThreads.tsx`: refreshes the named-thread list when the active thread changes so automatically created subtopic threads appear.
- `src/lib/chatMemory.test.ts`: tests sibling-thread scoping, excluding the active thread and unrelated topics, the 1,500-character cap, and empty memory.

Task B's initial CI verification passed (25 tests across four files, progression guard, AI V2 on/off builds, and Edge Function security workflow). The type-check step remains non-blocking and reports existing unrelated diagnostics; it is not a clean repository type-check. No authenticated live walkthrough was available.

### 3.2 Task B review blockers: durable pending actions and recovery

The owner then identified a more serious gap: saving ordinary per-thread progress was not enough to guarantee that an unfinished action could be recovered after refresh, sign-out/sign-in, or switching devices. A second issue was that a child subtopic thread could not independently provide the parent topic's complete block order.

These were fixed in the Task B review increment, documented in `BUILD_SPEC.md` section 5.4 and the subsequent “Task B review corrections” subsection.

Changes:

- `src/lib/lessonFlow.ts`:
  - Extended `PendingLessonAction` to preserve action kind, original request, source and destination thread IDs, source session key, expected outcome/state, and bounded recovery context.
  - Added deterministic IDs for the same logical action so a retry does not create a different action or destination.
  - Added defensive restoration of Continue, Logic Checks, retry, and next-block actions.
  - Added assistant response de-duplication by action ID.
- `src/pages/CourseTutorPage.tsx`:
  - Persists a pending action to `session_states` before making the tutor request.
  - Saves the transcript response and destination progress before clearing the pending action.
  - Updates the in-memory conversation cache only after Supabase confirms the write.
  - Reconciles a response already saved when clearing the pending marker fails.
  - Allocates the destination thread ID before thread creation and reuses it on retry.
  - On a new session, queries the user's pending lesson states and reopens the correct subtopic from Supabase rather than relying on browser storage.
  - Persists the parent topic's complete block list in the root lesson state and carries navigation metadata into child threads, allowing first/next-block controls to be restored.
  - Keeps one recovery control visible while an action is pending.
  - Avoids resetting lesson progress to an empty state when a progress read fails.
- `src/lib/lessonFlow.test.ts`: expanded tests for deterministic IDs, action-context restoration, deduplicated responses, Continue/Logic Checks recovery, and parent-topic block-list restoration.

This reuses the existing `session_states` JSON state and existing unique `(user_id, session_key)` index. Read-only inspection confirmed RLS is enabled and ownership is scoped to `auth.uid() = user_id`. No migration was needed.

### 3.3 Workflow retry latency increment

A later review found that retrying a failed first response for a new subtopic could repeat the lesson-card lookup and JSON planning call even though the plan had already been saved.

Changes:

- `src/lib/lessonFlow.ts`: added `hasReusableLessonPlan`, which accepts a cached plan only if it belongs to the requested block, is in the teaching phase, has the expected part count, and every part has a title and assigned ideas.
- `src/pages/CourseTutorPage.tsx`: retries reuse the saved plan when valid; missing, incomplete, or wrong-block plans still use the existing planning path.
- `src/lib/lessonFlow.test.ts`: tests valid reuse, wrong-block rejection, and incomplete-plan rejection.

We deliberately did **not** pre-generate future parts. The tutor endpoint reserves AI quota per request, and generating parts a student may never read could waste the student's daily allowance. No extra AI validation call was introduced.

The code increment was committed as `a500efcf4797fc56b9033024b66f41d266daea03`; documentation follow-up commits included `7ab47f6` and `ec2da7f` (short SHAs). Its CI run passed 31 tests across four files, the progression guard, both AI V2 builds, and the Edge Function security workflow.

### 3.4 Provider order: Groq primary, Gemini fallback

The owner requested that Groq become the default provider and Gemini become the fallback. The current `supabase/functions/tutor-v2/index.ts` header documents Groq as primary and Gemini 3.1 Flash Lite / Gemini 3.5 Flash Lite as fallbacks. The endpoint also falls back to the legacy Gemini proxy if no V2 provider produces a usable response.

Today's provider-related work included:

- Groq stream/continuation tests and tutor Edge Function test coverage.
- Making the Groq Deno tests dependency-free.
- Fixing SSE fixture delimiters.
- Adding tests for Groq continuation failure and completion.
- Correcting provider-order and fallback documentation.

Relevant commits visible in today's branch history include:
- `33cccea` — test Groq stream continuation and tutor Edge Function.
- `005bc61` — make Groq Deno tests dependency-free.
- `d4a6844` — cover Groq continuation failure and completion.
- `6fed570` — fix Groq SSE fixture delimiters.
- `2d2b3be` — correct provider order and fallback description.

**Important distinction:** provider routing and its tests are code changes on the feature branch. No Supabase Edge Function was deployed today. The live environment must not be assumed to use the new provider order until the owner deploys the function.

### 3.5 Stage-specific prompt architecture

The CSC 101 preview exposed a continuation-quality problem. We split the tutor's instructions into stage-specific modules so a first lesson part, later lesson part, clarification answer, logic check, evaluation, and supplementary teaching card no longer share one large inline prompt.

New files:

```text
src/lib/ai/prompts/
  teaching/
    style-contract.ts
    initial-teaching.ts
    continuation-teaching.ts
    teaching-card.ts
  questions/
    student-question.ts
  assessments/
    logic-check.ts
    answer-evaluation.ts
  index.ts
  prompts.test.ts
```

Changes:

- `style-contract.ts`: shared teaching-quality rules for academic level, explanation sequence, formatting, terminology, factual precision, examples, and avoiding filler.
- `initial-teaching.ts`: dedicated prompt for the first teaching part.
- `continuation-teaching.ts`: parameterized prompt for later parts, using earlier teaching as context and teaching only the current part's assigned ideas.
- `teaching-card.ts`: separate supplementary callout prompt.
- `student-question.ts`: separate clarification-answer prompt.
- `logic-check.ts` and `answer-evaluation.ts`: separate assessment prompts.
- `index.ts`: stage selector.
- `CourseTutorPage.tsx`: replaced inline prompt builders with imports from these modules. Provider routing and the client-owned lesson state machine were not intentionally changed in this prompt refactor.
- `prompts.test.ts`: tests prompt selection, continuation constraints, independent question/check/evaluation stages, shared style rules, and supplementary card content.

### 3.6 Fixes prompted by the latest CSC 101 preview

The owner pasted two AI messages from CSC 101, “The Genesis of Computation” / “Early Mechanical Calculation”. The first was the earlier teaching part; the second was the later teaching part with supplementary callouts. The second part repeated too much of the first.

We identified these concrete content problems:

1. Part 2 re-explained abacus/carrying and Pascal/Leibniz material already covered in Part 1.
2. The opening paragraph was effectively repeated.
3. The same “Early Mechanical Calculation” framing appeared again without enough forward movement.
4. Historical capabilities were conflated: Pascal's Pascaline was credited with multiplication, and Pascal and Leibniz's machines were described too broadly as if both automated multiplication.
5. Simplified gear/tooth explanations were presented too literally, rather than identified as conceptual illustrations.
6. Professional vocabulary entries appeared in one run-on paragraph instead of one term per line. (A prior A3 renderer fix already addresses this class of formatting issue; verify the current rendered result.)

Follow-up fixes on the current branch:

- `CourseTutorPage.tsx`: for later teaching parts, previous assistant lecture turns are removed from the model chat history. The actual earlier teaching transcript is supplied once in the dedicated continuation context. Student turns are retained. This avoids sending the same assistant lecture both as chat history and as continuation context.
- `continuation-teaching.ts`: explicitly states that the previous transcript is context, not source text to rewrite; forbids a second explanation of already-taught concepts; requires identifying genuinely new ideas; if all assigned ideas are already covered, the model must say so briefly rather than duplicate the lesson.
- `style-contract.ts`: adds the historical distinction:
  - Pascaline: addition and subtraction.
  - Leibniz's Stepped Reckoner: stepped-drum mechanism supporting multiplication by repeated addition and division by repeated subtraction.
  - Do not attribute multiplication to Pascaline or Leibniz's mechanism to Pascal.
  - Label simplified gear models as conceptual illustrations, not exact descriptions of every historical machine.
- `prompts.test.ts`: tests the factual constraints and continuation no-repeat rules.
- Corrected the shared prompt line separator to `'\\n'` so prompt rules are separated by actual newlines.

The latest commits include:
- `534d09f` — avoid replaying prior teaching in continuation model history.
- `ec0fc6c` — add historical calculator accuracy to shared teaching contract.
- `90eba3d` — strengthen no-repeat rules for continuation teaching.
- `e518938` — test stronger continuity and historical accuracy rules.
- `0386817` — fix shared prompt line separators.
- `5f9e44a` — record continuation duplication and accuracy fixes / update BUILD_SPEC report.

The follow-up is a **prompt/context mitigation**, not a deterministic semantic duplicate detector. It reduces the duplicated context and gives the model stronger constraints, but it cannot mathematically guarantee that a generated answer contains no semantic overlap. Do not describe this as a hard duplicate-rejection system.

## 4. Problems encountered and investigation findings

### 4.1 Real tutor logs: latency and provider failures

The log review earlier today showed successful `tutor-v2` HTTP 200 responses, but response durations were approximately **4.2 seconds, 8.9 seconds, and 20.7 seconds**. These timings show that a 200 response does not mean the tutor is fast enough or that the content is correct.

The logs also showed Gemini failures/HTTP 400 responses followed by fallback to Groq. This was useful evidence that fallback was being exercised, but it also means provider failures can add latency before a usable response is produced.

**Not yet completed:** no controlled latency benchmark or before/after performance comparison was completed today. Do not claim that Groq routing or cached-plan reuse has already produced a measured end-user speed improvement.

### 4.2 SSE final-buffer / last-chunk concern

During log and streaming investigation, we identified a possible final-buffer flushing defect across the Edge Function/browser SSE path: the final text chunk may remain buffered and not be emitted/parsed when the stream closes without a trailing delimiter/newline. This can make a response appear incomplete even if the upstream provider completed.

Tests were added around Groq streaming, continuation failure, and completion, and the SSE test fixture delimiter issue was corrected. However, the final-buffer concern was **not confirmed as fully fixed** in the current branch during today's investigation. Claude should inspect both:
- `supabase/functions/_shared/groq.ts` and the `tutor-v2` stream relay/finalization path.
- The browser SSE reader/parser used by the tutor client.

Check that decoder flush, residual buffer processing, final event parsing, and stream close are correct for both newline-terminated and non-newline-terminated final events. Add a regression test reproducing the exact final-chunk case before declaring this resolved.

### 4.3 Consecutive AI messages and hidden continuation marker

The logs showed `[LESSON_CONTINUE]` in the client-owned workflow. This is a control signal, not a student answer. The implementation already excludes hidden client control messages such as `[LESSON_CONTINUE]` and “Ready for <block>” from model history. Still verify that consecutive assistant messages are intentional stage outputs (for example teaching followed by a separately generated teaching card) and are not accidentally treated as one user-visible lesson or mistaken for an extra student turn.

### 4.4 Content quality problems in the earlier session

The investigation also recorded:
- A response that appeared unfinished.
- Incorrect historical claims.
- The typo “Babbles's”.
- Over-simplified analogies comparing historical calculating machines with cards/CPU components.
- Repeated material across teaching parts.

The current prompt refactor and historical constraints address some of these causes, but no comprehensive factual review of every CSC 101 lesson card or every generated lesson was completed. The model can still produce unsupported claims or awkward examples.

## 5. Verification status at the time of this handoff

### Current latest commit

`5f9e44a1746e9c3fa75bf9dad05cacfbb337d922` on `feat/ai-v2-complete`.

### GitHub Actions

- Latest client lesson-flow workflow run: `49628032022`.
- Latest job `client-flow`: **completed successfully**.
- Steps completed successfully:
  - dependency installation;
  - Vitest suite;
  - client-owned progression guard;
  - AI V2 enabled production build;
  - AI V2 disabled production build.
- The repository TypeScript step is configured as non-blocking because of known pre-existing diagnostics. A successful workflow does **not** mean the repository has a clean TypeScript check.
- Edge Function security workflow run `49628031955`: **completed successfully**.
- The security workflow is a test workflow only; it does not deploy the Edge Function.

Earlier Task B/recovery CI evidence is recorded in `BUILD_SPEC.md` sections 5.3–5.5:
- Task B baseline: 25 tests across four files; both V2 builds and progression guard passed.
- Task B review blockers: 29 tests; both builds and progression guard passed.
- Durable resume/navigation corrections: 30 tests; both builds and progression guard passed.
- Workflow retry latency increment: 31 tests; both builds and progression guard passed.
- Edge Function security workflows passed for those respective commits.

### Vercel preview

At the time of this handoff, the Vercel deployment for the latest commit was still **BUILDING**, not READY:

- Deployment ID: `dpl_ATnUFxQbKLDZu6qtZYRg2oWCNchg`
- Preview URL: https://cyberwiki-cybermentor-fusion-fh98qio3w.vercel.app
- Branch/SHA: `feat/ai-v2-complete` / `5f9e44a1746e9c3fa75bf9dad05cacfbb337d922`
- Vercel commit status was still pending when checked.

Do not tell the owner to test this preview until Vercel reports READY. Recheck deployment status before any test instructions.

## 6. What is not done / must remain explicit

1. **No production merge.** Nothing from this work has been merged to `main`.
2. **No Supabase Edge Function deployment.** The Groq-primary/Gemini-fallback code remains branch code until the owner deploys it.
3. **No database migration.** The changes reused existing tables and JSON state.
4. **No authenticated end-to-end recovery test** across refresh, failed request, retry, logout/login, and a second device. Pure tests cover the recovery logic, but they do not replace a real signed-in browser walkthrough.
5. **No complete latency benchmark.** The observed 4.2s/8.9s/20.7s values need a controlled baseline and comparison.
6. **SSE final-buffer flushing remains an investigation item** until a targeted regression test and code inspection prove it is fixed.
7. **Prompt-based duplicate prevention is not deterministic.** The latest change reduces repetition risk but does not guarantee semantic uniqueness.
8. **No full content audit** of all CSC 101 lesson material was completed.
9. **Task C is not started.** Do not begin the recap thread/resume implementation until the owner reviews Task B and this handoff.
10. **Type-check is not clean.** Existing unrelated TypeScript diagnostics remain non-blocking in CI.

## 7. Suggested review questions for Claude

Please review the actual diff and answer these questions before proposing further implementation:

1. Is the pending-action persistence protocol truly crash-safe at every boundary? In particular, inspect the order of: pending intent write → tutor request → transcript write → destination progress write → pending marker clear → source transition retirement. Identify any state where a retry could lose an action, duplicate a response, or reopen the wrong thread.
2. Does cross-device recovery query and reconcile all relevant pending states correctly, including a pending next-block transition where the destination thread exists but its first response or progress write failed?
3. Is parent-topic block order always restored from the root state, including when the student opens a child thread directly from the thread list?
4. Is sibling memory strictly scoped by user, course, and parent topic, and does the 1,500-character cap apply after formatting?
5. Does the continuation prompt receive the correct prior transcript and only the correct current-part ideas? Is removing all prior assistant turns for later teaching calls safe, or could it discard useful assistant clarification context that should be retained?
6. Is the SSE final chunk reliably flushed and parsed in both the Edge Function relay and browser client?
7. Does Groq fallback handling distinguish provider failure before first token, mid-stream failure after partial text, empty completion, timeout, and cancellation? Can fallback accidentally concatenate two partial answers?
8. Are latency logs sufficient to distinguish time-to-first-token, total generation time, fallback time, and client-side persistence/render time?
9. Are the historical facts and analogies accurate and appropriately qualified? Are the prompt tests asserting useful constraints without overfitting to one exact wording?
10. What is the smallest safe next change? Please do not start Task C, merge, deploy, or run migrations as part of this review.

For each finding, classify it as:
- **Confirmed defect** (with file/function and evidence);
- **Risk / missing test** (explain the failure mode);
- **Working as intended** (cite the relevant implementation/test);
- **Not enough evidence** (state what is needed to verify).

## 8. Files Claude should inspect first

- `BUILD_SPEC.md` — original requirements and reports, especially sections 5.3–5.6 and section 7.
- `src/pages/CourseTutorPage.tsx` — lesson orchestration, prompt assembly, pending action persistence/recovery, thread creation, navigation.
- `src/lib/lessonFlow.ts` and `src/lib/lessonFlow.test.ts` — pure state transitions, pending action IDs, restoration, retries, plan reuse.
- `src/lib/chatMemory.ts` and `src/lib/chatMemory.test.ts` — topic-scoped memory.
- `src/components/ChatThreads.tsx` — named-thread refresh/switching.
- `src/lib/ai/prompts/**` — stage-specific prompt architecture and tests.
- `src/components/SafeMarkdown.tsx` — callout and vocabulary formatting.
- `supabase/functions/tutor-v2/index.ts` — provider order, quota, request/stream orchestration.
- `supabase/functions/_shared/groq.ts` — Groq streaming and continuation behavior.
- Gemini adapter/shared model files under `supabase/functions/_shared/`.
- The browser SSE parser/reader used by the client.

## 9. Final status

Today's work materially improved lesson-thread isolation, durable action recovery, retry behavior, provider selection, and teaching prompt separation. The latest branch CI checks passed for the client flow and Edge Function security tests. The remaining risks are not hidden: live authenticated recovery, real latency measurement, SSE final-buffer correctness, and the limits of prompt-only duplicate prevention still need review.

**Claude's task is to independently challenge this implementation, identify any correctness gaps, and give a prioritized review. Do not assume that a green CI run proves the live multi-device workflow is correct.**
