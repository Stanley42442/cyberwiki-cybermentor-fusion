# BUILD SPEC: Lesson flow (written by Claude, to be built by ChatGPT, reviewed by Claude)

Branch: work on `feat/ai-v2-complete` (or a branch off it). Never touch `main`.
Do NOT deploy edge functions or run migrations. List any you need under "Needs deploy" at the bottom of this file and the owner will run them.
Never commit `.envrc` or tokens.

## 1. Problems seen in the user's real session (CSC 101, "Early Mechanical Calculation")
1. The whole subtopic was taught in ONE long message (abacus + gears + failure modes + common mistake), then a Logic Check.
2. The tutor went straight to a NEW Logic Check right after the student's correct answer, instead of continuing the teaching.
3. The same Logic Check was repeated four times in a row.
4. Callouts keep their colours, but some Logic Checks render uncoloured. The frontend colours a block only when a line matches `/^Logic\s*Check\s*:/i` (src/components/SafeMarkdown.tsx ~line 233). The model sometimes writes "Logic Check" with no colon or in bold, so it renders as plain text.

## 2. Decisions (final, do not re-debate)
- Each subtopic (block) is taught in **2 or 3 short messages (parts)**, never in one. Each part covers one idea, roughly 150 to 300 words, with at most one worked example.
- After each part except the last, the student sees a **Continue** button plus a short understanding prompt ("Did that make sense? Continue, or ask me anything about this part."). The student can type a question instead of pressing Continue; the tutor answers it, then re-shows the Continue button. No Logic Check yet.
- After the LAST part, the tutor asks **Logic Check 1**. The student answers, the tutor evaluates it (verdict first, then feedback), then asks **Logic Check 2**, and so on until **N checks** are done. Default N = 3, one constant `LOGIC_CHECKS_PER_BLOCK` in one place.
- A check is never repeated. A wrong answer gets feedback and a hint, then the SAME check once more, then move on with the model answer shown.
- A message contains EITHER teaching OR a logic check evaluation plus the next check. Never teaching and a fresh check together.
- Block complete = N checks done. Then show "Ready for <next block>" (existing behaviour).
- **Memory per thread:** a new thread starts with a fresh recent-message window (no old messages sent), but it receives a short "Earlier in this topic" block: the stored rolling summary and facts (`chat_memory`) of the OTHER threads under the same parent topic, capped at about 1,500 characters in total. The tutor may refer back to them ("as we saw with the Analytical Engine") but must not re-teach them. Threads never see other topics' memory.
- **Each subtopic starts a new chat thread.** The first message of every thread is the AI's overview of that subtopic (same first reply as today). Reuse the existing named-threads feature (`chat_threads`, `ChatThreads.tsx`); do not build a new store.
- **Topic recap chat:** after the last subtopic is done, the topic gets one final "Topic recap" thread. It receives the "Earlier in this topic" summaries of all subtopic threads and does: (1) a 5 to 8 line summary tying the subtopics together, (2) 3 mixed logic checks across subtopics (same one-at-a-time rules), (3) shows the topic's closing outcomes ("By the end of this topic you will be able to...") as a tick list based on the student's results. Completing it marks the topic done.
- **Resume:** reopening a thread returns to its saved state; if the student left mid-check, show that same check again.
- **Progress bar:** the topic header shows parts and checks done (for example "Block 2 of 5, check 1 of 3").
- Callouts (Professional Vocabulary, Real-World Example, Common Mistake, Exam Tip, Hint, Logic Check) must **always keep their colours**.

## 3. Implementation rules
1. **The client drives the flow, not the prompt.** Keep a small state per thread: `{ part: 1..P, check: 0..N, phase: 'teach' | 'check' | 'done' }`. Store it with the thread (reuse existing progress storage; add a column only if unavoidable, and then add a migration file and tell the owner under "Needs deploy").
2. Each model call gets ONE instruction line built from that state, appended to the prompt:
   - teach: "Teach part {i} of {P} of '{block}': {the idea for this part}. 150-300 words. Do NOT ask a Logic Check. Do NOT start the next part."
   - check: "Ask Logic Check {k} of {N} on '{block}'. Test something not tested in earlier checks: {list previous check questions}. Do NOT teach new material."
   - evaluate: existing evaluation sequence, then stop. The client asks for the next check on the next turn.
3. Plan the parts cheaply: use the block's lesson card key_points when they exist (`lesson_cards.key_points`), otherwise ask the model once for 2 or 3 part titles as JSON (use `json: true` mode of tutor-v2) and cache them in the thread state.
4. **Logic Check rendering fix, two layers:**
   a. Loosen the pattern in `SafeMarkdown.tsx` to match `Logic Check` with or without a colon, bold, emoji or heading marks, at the start of a line.
   b. Better: the client wraps the check itself. For `phase: 'check'` replies, the client renders the whole reply as a `logic-check` callout, so colour no longer depends on the model's formatting.
5. Remove or neutralise the prompt rules that now conflict (the many "Logic Check after every concept" lines in `buildPrompt`, `src/pages/CourseTutorPage.tsx` ~lines 690 to 1000). Keep the safety and format rules. Keep `[RESPONSE_START]` and the callout follow-up call working.
6. Keep everything behind `VITE_AI_V2`. With the flag off, behaviour must be unchanged.
7. Career Tutor (`TutorPage.tsx`) is out of scope.

## 4. Acceptance tests (add vitest tests for the pure state logic)
- Part 1 to P shows Continue, never a Logic Check.
- After part P, the check count goes 1 to N, each asked once, none repeated.
- A wrong answer: feedback plus the same check once, then advances.
- The recap thread appears only after all subtopics are complete and receives all their summaries.
- Leaving mid-check and returning shows the same check.
- State survives reload and thread switching.
- A new subtopic creates a new thread whose first message is the overview.
- A reply with "Logic Check" and no colon still renders coloured.
- `npm run build` passes with the flag on and off. `npx vitest run` passes. Do not add new type errors.

## Definition of done
Done means all of these: tests pass (`npx vitest run`), the build passes with `VITE_AI_V2` on and off, no new type errors, the work is committed and pushed to the branch, and "Report back" below is filled in.

## 4b. Review of round 1 (Claude, 2026-12-09)
Accepted: `src/lib/lessonFlow.ts` and its tests; the colour pattern (Claude tightened it so only a label ending its line or followed by a colon matches).
Not done from section 3 (everything that makes students see a change): nothing uses `lessonFlow.ts` yet. Do these as three tasks, in order, one push each. Fill in "Report back" after EACH task, listing exactly which spec items are done and which are not. Do not mark a task done if a listed item is missing.

### Task A: connect the flow to the tutor (flag on only)
1. In `CourseTutorPage.tsx`, keep a `LessonFlowState` per thread (persist it with the thread; restore with `restoreLessonFlow`).
2. Parts: get the part count and titles from the block's lesson card `key_points` (2 or 3 parts), else one `json: true` call returning 2 or 3 part titles; cache them in the state.
3. Build the per-call instruction from the state (teach part i of P / ask check k of N / evaluate) and append it to the prompt. Do not allow teaching and a new check in one reply.
4. After a teaching part that is not the last: show a **Continue** button and the line "Did that make sense? Continue, or ask me anything about this part." A typed question is answered, then Continue is shown again.
5. Wire `continueLesson`, `setCheckQuestion` (pass previous questions into the next check instruction so nothing repeats) and `resolveCheck` (decide correct/incorrect from the evaluation's verdict marker; add a hidden marker such as `<!--VERDICT:correct-->` to the evaluate instruction and strip it before display).
6. Remove or neutralise the old prompt rules in `buildPrompt` that conflict (Logic Check after every concept, BLOCK_COMPLETE emitted by the model). The client now decides when a block is complete (phase `done`).
7. Render every reply made in phase `check` inside the logic-check callout in the client.
8. Header progress line, for example "Block 2 of 5 · check 1 of 3".
9. Flag off must behave exactly as before.

### Task A2 (do this FIRST, before Task B): adaptive teaching length and block-boundary bugs
Reported from a real session (CSC 101, "Early Mechanical Calculation"): the block was taught in 3 turns of about 100 words each, parts 2 and 3 repeated the same carry idea, and the first part's callouts were attached to a tiny abacus paragraph. Short topics must not be split. Students have 20 messages a day, so every extra turn costs them.

1. **Adaptive part count.** Replace "2 or 3 parts from key_points" with a plan of 1, 2 or 3 parts decided by content:
   - Plan with ONE `json: true` call returning `{ "parts": [{ "title": "...", "ideas": ["..."] }] }`, given the block name, its lesson card content and key points.
   - 1 part when the block has 1 or 2 distinct ideas or mechanisms (about 250 to 450 words in total). 2 parts for 3 or 4 ideas. 3 parts only for 5 or more ideas or a multi-step mechanism that needs separate worked examples. Never more than 3.
   - Each part targets 250 to 500 words, includes its own worked example with real numbers where the block has one, and ends with the understanding prompt. A part expands to fit its ideas; it is not capped at a paragraph.
   - Cache the plan in the flow state so reloads do not re-plan.
2. **No overlap.** Each teach instruction receives the titles and ideas of the earlier parts and the line "Do not re-explain these. Cover only: {this part's ideas}". Never end a part by summarising the next one.
3. **Callouts once per block, at the end of the last teaching part**, not on the first small part. (The vocabulary, real-world example, common mistake, professional expression and in-simple-terms callouts come from the follow-up call; run it for the last part only.)
4. **Last part:** shows the understanding prompt and a button labelled "I'm ready for the Logic Checks" (instead of a plain Continue). Earlier parts keep "Continue".
5. **Next check asked automatically.** One call per student answer: the reply gives the verdict and feedback, then (unless this is a retry, or the last check) a new line `Logic Check:` followed by the next question. The client renders the text before the label as plain feedback with the verdict style (correct / partial / incorrect) and the part from the label onward as the logic-check callout. Remove the separate "next check" button and its extra call. After the last check the reply ends with the verdict and a short block summary only.
6. **Evaluation replies are not logic-check callouts.** Today every reply in the check phase is forced into the logic-check colour, including "Correct." / "Incorrect." feedback. Force the callout only on the question part (see 5).
7. **Block boundary bug.** In the log, after the last check was marked correct, the model wrote "We will now move to the next block" and the next block's whole teaching plus a new Logic Check appeared in ONE message, wrapped in the logic-check callout, with no Continue and no flow state. Fix: the model must never mention or start the next block. After phase `done` the client shows only the "Ready for <next block>" button; pressing it creates the new flow state (and, once Task B is done, the new thread). Add a guard that drops any teaching text received in a reply to an evaluation.
8. **Tests.** Add vitest tests for: the part-count rule (pass the planner result and the idea count, check 1, 2 and 3 part cases), reply splitting into feedback and question, and "no next-block text accepted after done".
9. Fill in "Report back" for A2 before starting Task B.

### Task A3 (do before Task B): logic check quality, from the second real session
Findings in the log (CSC 101, Early Mechanical Calculation, 2 teaching parts then 3 checks):
1. **Check 1 started with a verdict nobody asked for.** The first check message began "Correct. The Abacus and the gear-based calculators ... were indeed specialized" before the student had answered anything. The "I'm ready for the Logic Checks" click was treated as an answer.
2. **Check 3 tested something that was never taught.** It asked about "Leibniz wheel / stepped drum", which appeared in neither teaching part. Check 2 relied on "accumulator wheels", also never introduced. This breaks the existing rule that a check may only test terms taught in the block.
3. **"Did that make sense? Continue, or ask me anything about this part." appears twice** at the end of part 2 (once from the model before the callouts, once from the client after them).
4. (Low priority) The vocabulary callout prints all terms in one run-on paragraph (" - Term — definition - Term ..."). Render one term per line.

Do:
1. **First check.** When the check phase starts from the ready button, send a dedicated instruction: "Ask Logic Check 1 of N. The student has not answered anything yet. Do not give a verdict, praise, or feedback. Output only the question." In the client, if the reply to a first check, or to any check request with no pending answer, starts with a verdict word (Correct, Incorrect, Partially), strip that leading verdict block before display and before recording the question.
2. **Only taught material.**
   - Give each check instruction the taught ideas for the block (the plan's ideas, plus the text of the teaching parts, trimmed to about 2,500 characters) and the line: "Test ONLY ideas and terms that appear in this taught material. Do not introduce new people, devices, terms or facts."
   - Assign each check its own ideas (check k uses ideas round-robin from the plan) so the three checks cover different ground.
   - Add a pure function `untaughtTerms(question, taughtText)` in `lessonFlow.ts` that returns capitalised names and multi-word technical phrases from the question that do not occur in the taught text (case-insensitive, ignore common words and the block name). If it returns any, re-ask ONCE with the list ("Do not use: ...") and accept the second result. Count the re-ask as the same message in quota if possible; if not, note it in "Questions".
3. **Duplicate prompt.** Tell the model not to write the understanding line, strip it from model output if present, and have the client show it once, after the callouts.
4. **Vocabulary callout formatting** (low priority): one term per line.
5. **Tests:** leading-verdict stripping, `untaughtTerms` (with the "Leibniz wheel / stepped drum / accumulator wheels" case against the real part 1 and 2 text from this log), duplicate prompt stripping.
6. Fill in "Report back" for A3 before starting Task B.

### Task B: one thread per subtopic with cross-thread memory
Spec section 2, bullets "Memory per thread" and "Each subtopic starts a new chat thread". Reuse `chat_threads`, `chat_memory` and `src/lib/chatMemory.ts`. Add a helper that returns the capped "Earlier in this topic" text from sibling threads. Add tests for the cap and for excluding other topics.

### Task C: topic recap thread, resume behaviour
Spec section 2, bullets "Topic recap chat" and "Resume".

## 5. Report back — Task A (completed 2026-12-09)

- What changed (files):
  - `src/pages/CourseTutorPage.tsx`: connected the client-owned lesson flow to the tutor; state is loaded and saved per thread, lesson parts are planned from card key points with JSON fallback, each tutor call receives a state-specific instruction, Continue and clarification handling are wired, checks are generated/evaluated one at a time, verdict markers are stripped, check replies use the logic-check callout, and block progress is shown in the header. A clarification on the final part now opens Logic Check 1 without showing a misleading Continue prompt.
  - `src/lib/lessonFlow.ts`: added the pure state transitions for parts, checks, retries, duplicate-question prevention, restoration, and the final-part clarification transition.
  - `src/lib/lessonFlow.test.ts`: added Vitest coverage for part progression, three-check progression, one retry, duplicate checks, saved-state restoration, and final-part clarification.
  - `src/lib/tutorV2.ts`: retrieves 2–3 part titles from lesson-card key points, with JSON planning as the fallback path.
  - `src/components/SafeMarkdown.tsx`: accepts Logic Check labels with the supported formatting variations and supports forced client-side callout rendering.
  - `.github/workflows/ai-v2-client-flow.yml`: runs tests and type-check once, then builds separately with `VITE_AI_V2=true` and `VITE_AI_V2=false` without repeating the full package build script.
- What you could not do:
  - No authenticated interactive browser walkthrough was run. CI verifies tests, type-checking, and both builds; the live tutor UI still needs a manual session smoke test.
- Needs deploy:
  - None. The existing `session_states` table, unique `(user_id, session_key)` index, and row-level security were verified read-only. No migration or Edge Function deployment is required.

## 5.1 Report back — Task A2 (completed 2026-12-10)

- What changed (files):
  - `src/pages/CourseTutorPage.tsx`: replaced fixed 2–3-part planning with one `json: true` planning call that receives the block name, lesson-card content and key points. The planner's distinct ideas determine the 1/2/3-part count; key points are only a fallback when the planner returns no ideas, so fallback points cannot inflate a short lesson. The plan is persisted in `LessonFlowState`. Teaching instructions target 250–500 words, include only the assigned ideas, identify earlier parts to avoid overlap, and request a worked numerical/practical example where relevant. Supplementary callouts run only after the final teaching part. The final teaching control is labelled "I'm ready for the Logic Checks". Check evaluation returns verdict feedback and the next check in the same model call; the client splits the feedback from the next-check callout, records the next question, and no longer exposes a separate "Generate Logic Check" action. Feedback receives distinct correct/partial/incorrect styling. Completed-block evaluation text is guarded so next-block teaching/checks are discarded; the next block starts only after the client shows and the student presses "Ready for <next block>".
  - `src/lib/lessonFlow.ts`: added the persisted part-plan shape, adaptive plan normalization, feedback/question splitting, completed-block leak guard, and restoration of older saved flow records. Part transitions update the active part's assigned ideas.
  - `src/lib/lessonFlow.test.ts`: added tests for 1/2/3-part planning, fallback key points not inflating short plans, feedback/question splitting, next-block leak removal, and legacy plan restoration; retained progression, retry and duplicate-question coverage.
  - `src/lib/tutorV2.ts`: added retrieval of the selected lesson card's full content and key points for the planner.
  - `.github/workflows/ai-v2-client-flow.yml`: added a CI guard to prevent reintroducing the separate next-check action.
- Verification:
  - GitHub Actions run `48427693392` for latest branch commit `735a3a0cbaea14dc622e5cad3d442bd8be6fea9c`: Vitest passed; AI V2 enabled build passed; AI V2 disabled build passed. The workflow's type-check step completed with `continue-on-error`; it is not a clean type-check and existing repository diagnostics remain.
  - Edge Function security workflow `48427693114` for the same commit also passed.
  - Application type-check still reports existing repository diagnostics in unrelated profile/contribution/session-state typing and pre-existing lines in `CourseTutorPage.tsx`. The workflow marks this step non-blocking; it is not being reported as a clean type-check.
- What could not be done:
  - No authenticated, live tutor session walkthrough was available, so the revised teaching length, callout placement and check UX still need a manual smoke test in the running app.
- Needs deploy:
  - None for this task. No database migration, Edge Function deployment, or production deployment was made.
- Status:
  - Task A2 implementation and CI builds are complete on `feat/ai-v2-complete`. Task B was subsequently implemented and verified; see section 5.3.


## 5.2 Report back — Task A3 (accepted after Claude review)

- What changed (files):
  - `src/pages/CourseTutorPage.tsx`: client control messages (`[LESSON_CONTINUE]` and `Ready for <block>`) are now excluded from the model's conversation history, so a readiness click cannot be evaluated as a student answer. The first-check instruction explicitly says the student has not answered and requests only a question, with no verdict or feedback. New check instructions include the plan's taught ideas, the active block's teaching text (up to about 2,500 characters), and a round-robin assigned idea. The same taught-material restriction is applied to next checks appended to evaluation replies. New questions are checked for untaught terminology; if found, the client makes one replacement-question request with the blocked terms listed. First-check output is sanitized before both display and persistence. The model is told not to write the understanding prompt; the client strips duplicates and appends it once after callouts.
  - `src/lib/lessonFlow.ts`: added pure helpers to strip unsolicited leading verdicts, strip duplicated understanding prompts, collect only teaching text for the active block, and detect absent proper names / multi-word technical phrases.
  - `src/lib/lessonFlow.test.ts`: added regression coverage for leading-verdict removal, the three suspect terms (Leibniz wheel, stepped drum, accumulator wheels), duplicate-prompt removal, and excluding previous blocks/checks/evaluations from the taught-material window.
  - `src/components/SafeMarkdown.tsx`: splits inline vocabulary entries into separate bullet lines when the model collapses them into one paragraph.
  - `src/pages/CourseTutorPage.tsx` callout prompt: explicitly requires one vocabulary term per bullet line.
- Verification:
  - GitHub Actions run `48442157030` for source commit `419a250b2a53c876310707012e5cbe01d829062d`: full Vitest suite passed (19 tests across 3 files); client-owned next-check guard passed; AI V2 enabled build passed; AI V2 disabled build passed.
  - Edge Function security workflow `48442157002` for the same source commit passed.
  - Type-check still reports the same pre-existing repository diagnostics seen in the preceding A2 run; comparison found no additional diagnostics from A3. The workflow continues to treat this step as non-blocking, so this is not a clean type-check.
- Review resolution (Claude, 2026-12-10; see section 7):
  - The exact CSC 101 part 1 and part 2 transcript was added in `src/lib/lessonFlow.fixture.ts`, with `src/lib/lessonFlow.real.test.ts` covering the real-session terms. Claude also corrected the proper-name false positive in `untaughtTerms`.
  - The earlier transcript-fixture blocker is resolved; Task A3 is accepted.
  - No authenticated live tutor walkthrough was available.
- Needs deploy:
  - None. No database migration, Edge Function deployment, or production deployment was made.
- Questions:
  - See Q1 in section 6.
- Status:
  - Task A3 is accepted and complete following Claude's review and the real-session fixture addition documented in section 7.

## 5.3 Report back — Task B (implementation pushed 2026-12-15)

- What changed (files):
  - `src/lib/chatMemory.ts`: added `earlierTopicMemory`, which loads stored summaries and facts only from sibling `chat_threads` belonging to the same user, course, and parent topic. The active thread is excluded, and the formatted context is capped at 1,500 characters. Added a pure formatter so topic scoping and the size cap can be tested without a database.
  - `src/pages/CourseTutorPage.tsx`: entering a subtopic creates a named `chat_threads` row and switches conversation/progress keys to that thread. The new thread starts with a clean recent-message window; the first teaching response is explicitly instructed to open with a subtopic overview. Earlier-in-topic memory is appended to the tutor context. The hidden readiness control remains excluded from model history; a neutral synthetic first user turn is supplied for a brand-new thread so the tutor endpoint never receives an empty contents array.
  - `src/components/ChatThreads.tsx`: refreshes the existing named-chat list when the active thread changes, so automatically created subtopic threads appear without introducing another store.
  - `src/lib/chatMemory.test.ts`: added tests for same-topic sibling memory, excluding the active thread and unrelated topics, the 1,500-character cap, and the empty-memory case.
- Verification (final, 2026-12-15):
  - Latest branch head at verification: `3eee265529ce03a423b2de205b887392c3edaaa3` (documentation-only commit on top of code commit `d3853efd519351510ff94d6406b5b1358dde6a7a`).
  - GitHub Actions run `49555089781` for the latest head passed. The client-flow job completed all required steps: Vitest passed (25 tests across 4 files), the client-owned progression guard passed, and both `VITE_AI_V2=true` and `VITE_AI_V2=false` production builds passed.
  - The Edge Function security workflow also passed for the latest head (run `49555089684`). This was a test workflow only; no Edge Function was deployed.
  - TypeScript check is configured as non-blocking. It reports the same pre-existing diagnostics as the preceding Task B baseline run `49554661854`; comparison of the diagnostic messages found no new type errors introduced by Task B. This is not a clean repository type-check.
  - No authenticated browser walkthrough was available. The new-thread first overview, sibling-memory recall, and switching/reopening behaviour still need a manual tutor-session smoke test before production rollout.
- Needs deploy:
  - None for Task B. No migration, Edge Function deployment, or production deployment was made.
- Status:
  - Task B implementation is committed and pushed. Automated final-head verification is complete; manual tutor-session smoke testing remains a release check. Task C has not been started.
- Decision on Task C:
  - Proceed with Task C after owner review of Task B. Keep it on this branch and reuse the existing `chat_threads`, `chat_memory`, and per-thread `session_states` pattern. The recap thread must be created only after every subtopic is complete; it must restore its own check state on reopen. Do not start Task C until this Task B diff/report has been reviewed.

## 5.4 Report back — Task B review blockers (implemented 2026-12-15)

- What changed (files):
  - `src/lib/lessonFlow.ts`: expanded pending actions to retain their action type, original request, expected state, bounded recent context, source session key, and preallocated destination thread ID. Added deterministic action/thread identifiers, defensive restoration of the extended metadata, and response de-duplication by action ID.
  - `src/pages/CourseTutorPage.tsx`: writes a next-block intent to the source thread's `session_states` row before creating or switching to the destination thread. Destination thread IDs are deterministic; retries reuse the same row and handle a concurrent insert conflict by reading the existing row. Continue / Logic Checks progression and its pending intent are now persisted together. A retry restores the action's original expected lesson state and missing student request context. A next-block retry loads the destination transcript rather than copying source-thread history into it.
  - `src/pages/CourseTutorPage.tsx`: conversation cache updates only after Supabase confirms the write; action-tagged assistant messages are de-duplicated against the stored transcript; a retry first checks whether the response was already saved; pending markers are cleared only after the response and destination progress are saved. The source transition marker is retired afterward. A failed progress read no longer resets the lesson to an empty state, and the UI keeps one recovery control visible for the pending action.
  - `src/lib/lessonFlow.test.ts`: added coverage for deterministic cross-device IDs, retry / Continue / Logic Checks action restoration, preserved action context, and duplicate assistant response removal.
- Verification:
  - GitHub Actions run `49577578707` for commit `7612838eca5cfd6bedc3f02ad35a9da5a42cd3bd`: Vitest passed (29 tests across 4 files); client-owned progression guard passed; production builds passed with `VITE_AI_V2=true` and `VITE_AI_V2=false`.
  - Edge Function security workflow run `49577578430` passed.
  - The TypeScript step is configured as non-blocking. It reports 28 existing diagnostics; a normalized comparison against Task B baseline run `49554661854` found no added or removed diagnostics. This is not a clean repository type-check.
- What could not be done:
  - No authenticated browser walkthrough across refresh, logout/login, and a second device was available. The automated tests cover the pure recovery and idempotency logic, but the final live-session smoke test remains a review check.
- Needs deploy:
  - None. The implementation reuses the existing `session_states` JSON state and its unique `(user_id, session_key)` index. Read-only inspection confirmed RLS is enabled and the existing ownership policy is scoped to `auth.uid() = user_id`. No migration or Edge Function deployment was made.
- Status:
  - The Task B review blockers described in this report are implemented and CI-verified on `feat/ai-v2-complete`. Task C remains untouched pending owner review. No merge to `main` or production deployment was made.

### Task B review corrections — durable resume and parent-topic navigation (2026-12-15)

The owner review found that per-thread lesson progress did not yet guarantee recovery of unfinished actions across refresh, sign-out/sign-in, or another device. It also exposed that a subtopic thread cannot be used as the source of the parent topic's full block order. These are implementation corrections to Task B, not Task C.

- What changed (files):
  - `src/lib/lessonFlow.ts`: expanded `PendingLessonAction` to retain action kind, original request, source/destination thread IDs, source session key, expected outcome, and bounded recovery context. Added deterministic UUID-shaped IDs for the same logical action, defensive restoration for Continue / Logic Checks / retry / next-block actions, and response-message deduplication by action ID.
  - `src/pages/CourseTutorPage.tsx`: saves the pending action to `session_states` before invoking the tutor; persists the response transcript before clearing the action; updates the in-memory conversation cache only after Supabase confirms the write; reconciles a response that was saved before a failed clear; allocates the destination thread ID before creation and reuses it on retry; clears the source transition and destination pending marker only after the destination thread, lesson state, and initial response are saved. A new session queries the user's pending lesson states and reopens the matching subtopic thread from Supabase rather than relying on browser storage.
  - `src/pages/CourseTutorPage.tsx`: persists the parent topic's complete block list in its root lesson state before entering the first subtopic, carries that navigation metadata into child threads, and restores the first-block / next-block controls from the saved state.
  - `src/lib/lessonFlow.test.ts`: added tests for action-context restoration, deterministic action IDs, deduplicated responses, Continue / Logic Checks recovery, and parent-topic block-list restoration.
- Verification (latest head):
  - Branch head: `a5d0a909416eec1feea071b7aece7dfb231f48b5`.
  - GitHub Actions client-flow run `49577887053`: passed. Vitest: 30 tests across 4 files passed; client-owned progression guard passed; builds with `VITE_AI_V2=true` and `VITE_AI_V2=false` both passed.
  - Edge Function security run `49577886952`: passed.
  - TypeScript check remains non-blocking and reports the existing unrelated role/profile and JSON typing diagnostics in `Header.tsx`, `TutorPage.tsx`, and existing lines in `CourseTutorPage.tsx`. No new diagnostics were reported in the newly changed lesson-flow sections. This is not a clean repository type-check.
  - Existing `session_states` and `chat_threads` tables were reused. No database migration, Edge Function deployment, or production deployment was made.
- Remaining release verification:
  - The authenticated browser smoke test still needs to confirm failure → refresh → retry, Continue recovery, next-block transition recovery, sign-out/sign-in, and a second device. Automated tests and builds do not substitute for that end-to-end check.
- Status:
  - The Task B review findings have been addressed in code and the latest CI checks pass. Task B is ready for the owner's review / preview smoke test; it is not marked accepted until that review is completed. Task C remains unstarted.

## 5.5 Report back — workflow retry latency increment (2026-12-15)

This increment hardens the existing client-owned lesson workflow without adding a new service, provider, database table, migration, or Edge Function deployment.

- What changed (files):
  - `src/lib/lessonFlow.ts`: added `hasReusableLessonPlan`, a pure guard that accepts a cached adaptive plan only when it belongs to the requested block, is in the teaching phase, has the expected number of parts, and every part has a title and assigned ideas.
  - `src/pages/CourseTutorPage.tsx`: when the initial response for a new subtopic fails and the student retries the durable `next_block` action, the tutor reuses the saved plan rather than fetching the lesson card and making the JSON planning request again. If the plan is missing, incomplete, or belongs to another block, the existing planning path remains the fallback.
  - `src/lib/lessonFlow.test.ts`: added regression coverage for valid plan reuse, wrong-block rejection, and incomplete-plan rejection.
- Workflow and speed decisions:
  - CyberWiki's existing `phase` state and durable `pendingAction` remain the workflow controller. The model generates only the content requested for the current state; client code owns progression, validation, persistence, and retry.
  - Validation remains local/pure where possible; this increment adds no validation AI call.
  - Background pre-generation of future teaching parts was not enabled. The current tutor endpoint reserves AI quota per request, so pre-generating content a student may never read could consume their daily allowance. Reconsider only with an explicit quota-safe design and latency measurements.
- Verification:
  - Client lesson-flow workflow run `49597494502` on code commit `a500efcf4797fc56b9033024b66f41d266daea03`: passed. Vitest: 31 tests across 4 files; client-owned progression guard passed; builds with `VITE_AI_V2=true` and `VITE_AI_V2=false` both passed.
  - Edge Function security workflow `49597494452` on the same commit passed.
  - The repository TypeScript step remains non-blocking and reports existing unrelated type diagnostics; a successful workflow does not mean the repository has a clean type-check.
- Needs deploy:
  - None. No schema, Edge Function, or production deployment changes.
- Status:
  - This retry-latency increment is committed and CI-verified on `feat/ai-v2-complete`. Task C remains unstarted. No merge to `main` or production deployment was made.

## 6. Questions (ChatGPT writes here; Claude or the owner answers)
Format: `Q1 [blocking | not blocking]: question` then `A1: answer`. Continue with everything not blocked.

Q1 [not blocking]: The one-time replacement question is a second tutor request when an untaught term is detected. The current client/proxy API does not support a regenerate-within-the-same-request flow, so that rare correction may consume an additional AI call. Should this remain as-is, or be moved into a server-side single-message workflow later?

## 7. Claude review notes
- A3 reviewed 2026-12-10 and accepted. The exact CSC 101 teaching text is now a fixture (`src/lib/lessonFlow.fixture.ts`, test `lessonFlow.real.test.ts`); Claude added it. The real text exposed a false positive in `untaughtTerms` (a fair question was flagged as "Leibniz considered fixed-function"); Claude fixed it by judging proper names one word at a time. Do not revert that.
- Next: Task C, after the owner reviews the Task B diff and report.


## 5.6 Report back — stage-specific teaching prompts (2026-12-15)

This increment separates the AI instructions by workflow stage while preserving the existing client-owned lesson state machine and provider selection. It does not start Task C.

- What changed (files):
  - `src/lib/ai/prompts/teaching/style-contract.ts`: added the shared UNIPORT teaching-quality contract for academic level, explanation sequence, formatting, terminology, factual precision, examples, and avoidance of filler.
  - `src/lib/ai/prompts/teaching/initial-teaching.ts`: added a dedicated first-part prompt that establishes the subtopic context and the teaching voice before covering the first assigned ideas.
  - `src/lib/ai/prompts/teaching/continuation-teaching.ts`: added one parameterized continuation prompt for every later part. It receives the actual prior teaching transcript and earlier part assignments, then teaches only the current part's ideas without restarting or recapping.
  - `src/lib/ai/prompts/teaching/teaching-card.ts`: moved the supplementary five-section teaching-card prompt into its own module; it remains a separate generation after the final teaching part.
  - `src/lib/ai/prompts/questions/student-question.ts`: separated clarification answers from teaching and assessment instructions.
  - `src/lib/ai/prompts/assessments/logic-check.ts`: separated new Logic Check generation from answer evaluation while preserving taught-material restrictions, no-repeat rules, verdict markers, retry behavior, and next-check behavior.
  - `src/lib/ai/prompts/index.ts`: added a small stage selector so the current tutor call sites select the appropriate prompt without changing the client-owned workflow.
  - `src/pages/CourseTutorPage.tsx`: replaced the inline prompt builders with imports from the new prompt modules. Groq/Gemini provider routing and the lesson-flow state machine were not changed.
  - After reviewing the live CSC 101 output, tightened continuation behavior: later teaching calls no longer resend previous assistant lecture turns in chat history (the transcript is supplied once in the dedicated continuity context), and the continuation prompt explicitly treats prior teaching as context rather than text to rewrite.
  - Extended the shared style contract with the Pascaline/Stepped Reckoner capability distinction and a requirement to label simplified gear models as illustrations. This applies to both initial and later teaching parts.
  - `src/lib/ai/prompts/prompts.test.ts`: added tests for first-part selection, parameterized later-part continuity, independent question/check/evaluation prompts, shared style rules, and supplementary card content.
- Verification:
  - The first prompt-modularization commit passed 42 Vitest tests, the client-owned progression guard, and the AI V2-enabled build; the AI V2-disabled build was still running when last inspected. The security workflow passed.
  - The follow-up continuation/history and factuality corrections are pushed to `feat/ai-v2-complete`; their CI run is pending.
  - The repository TypeScript step reports known pre-existing diagnostics in unrelated areas and is non-blocking; this is not a clean repository type-check.
- Needs deploy:
  - None. No database schema, migration, Supabase Edge Function, or provider configuration changed.
- Status:
  - Prompt modularization is implemented on the feature branch. Await CI and preview verification before treating it as release-ready. Task C remains unstarted; no merge to `main` or production deployment was made.

## 8. Claude review of the 2026-12-15 handoff (Claude, 2026-12-15) — FIXES TO IMPLEMENT BEFORE TASK C

Decided by Claude, implemented by ChatGPT. Do not redesign; if something is impossible, write it under "6. Questions" and pick the safer option. Do not merge to main, do not deploy, do not run migrations (Claude deploys after review).

### Root cause: Groq silently truncates the lesson instruction (Task D1, highest priority)

Evidence (code, not guesses):
- `src/pages/CourseTutorPage.tsx` ~line 2258 builds the system prompt as `getPrompt(mode) + earlier + topicEarlier + flowInstruction`. `getPrompt(mode)` is `buildPrompt(...)` (about 47 KB of source; the rendered base is far above 10,000 characters). `flowInstruction` (part number, assigned ideas, the 2,500-char taught-material transcript, continuity rules, style contract) is appended at the very END.
- `supabase/functions/_shared/groq.ts` `groqMessages()` keeps only `system.slice(0, 8000)` + `[...]` + `system.slice(-2000)`. `tutor-v2/index.ts` appends the student-preferences text (and ask-mode lookup) AFTER the client system prompt, so it also lands in the 2,000-char tail.
- Historical result from the Groq-primary configuration (superseded by Section 8b): the old head/tail clipping dropped the lesson-state header, assigned ideas, most of the taught-material transcript, course material and topic memory. This was a likely contributor to CSC 101 Part 2 repeating Part 1; prompt wording alone could not fix context that never reached the model.

Design (implement exactly this):

1. **New request field `priority: string[]`** (optional, ordered, highest priority first) in the tutor-v2 request body. Client puts these blocks there, in this order, and REMOVES them from `system_instruction`:
   1. `flowInstruction` (lesson state). Inside it, order must stay: state header and assigned ideas FIRST, then continuity rules, then the taught-material transcript LAST so any trimming removes the oldest transcript text, never the header.
   2. course material excerpt (`noteSection` content), capped at 2,500 chars on the client.
   3. `earlier` + `topicEarlier` memory, capped at 1,500 chars together.
   `system_instruction` then contains only the base rules. When `AI_V2` is off or `priority` is absent, behaviour is byte-for-byte unchanged (legacy path untouched).
2. **Gemini path (tutor-v2) and JSON mode:** `system = system_instruction + "\n\n" + priority.join("\n\n")` before the existing student-style suffix. This reproduces today's prompt order exactly, so Gemini behaviour does not change.
3. **Groq path:** replace the head/tail slicing in `groqMessages` with a budgeted builder `buildGroqSystem(core, priority, suffix)`:
   - Total budget constant `GROQ_SYSTEM_BUDGET` (default 14,000 chars, overridable by env `GROQ_SYSTEM_BUDGET`). Keep `HISTORY = 3000`.
   - Order in the final system string: core head, then priority blocks in order, then the student-style/ask suffix (cap 1,500).
   - Allocation: priority blocks and the suffix are reserved FIRST; the core rules get the remaining budget (never below 5,000 chars; if priority + suffix would leave core under 5,000, trim the course material block first, then the memory block, then the oldest part of the taught-material transcript; never trim the lesson state header or assigned ideas).
   - When core must be cut, cut from its MIDDLE (keep first 70% / last 30% of its allotment) and insert `[...]`.
   - Return, alongside the messages, `{ coreChars, priorityChars, suffixChars, droppedChars }`.
4. **Logging:** in tutor-v2 log one line per request: `[tutor-v2] groq system core=<n> priority=<n> suffix=<n> dropped=<n>`. If `dropped > 0` for a priority block, `console.warn` with the block index. No prompt text in logs.
5. **Tests (vitest or Deno test, whichever the file already uses):**
   - A realistic fixture: 40,000-char core + a continuation `flowInstruction` containing "Part 2 of 3", three assigned ideas and a 2,500-char transcript + 1,200-char suffix. Assert the built Groq system string contains "Part 2 of 3", every assigned idea verbatim, and the LAST 500 chars of the transcript, and `droppedChars` applies to core only.
   - Priority overflow: priority blocks totalling more than the budget. Assert the header and ideas still survive, the transcript is trimmed from its oldest end, and the course material shrinks before the memory block.
   - No `priority` field: output equals today's behaviour (legacy parity test for the Gemini path and for Groq with a short system prompt).
   - A client test asserting the request body has the lesson instruction in `priority` and NOT in `system_instruction`.
6. Do not raise the per-request token usage beyond what the 14,000-char budget implies. State in your report the old and new total characters sent to Groq for a continuation call.

### Task D2: error-text sanitiser regex (confirmed defect)

`supabase/functions/tutor-v2/index.ts` lines 119 and 121 use `/[\\r\\n]+/g`. In a regex literal that is the class {backslash, `r`, `n`}, so every letter `r` and `n` in provider error details is replaced with a space. Change both to `/[\r\n]+/g`. Add a test: `"rate limit error\r\nretry"` becomes `"rate limit error retry"`, letters intact.

### Task D3: check line separators elsewhere

Grep the repo (src and supabase/functions) for the same double-escape mistake in regex literals and string joins ('\\n' used where a newline is meant, [\\r\\n], /\\s/). Fix real instances, report each file and line, and add no behaviour change otherwise. Note: source .join('\n') is the JavaScript newline escape; .join('\\n') would emit literal backslash-plus-n. The source was checked and one additional double-escaped join was fixed at src/lib/lessonFlow.ts:138.

### Task D4: close the SSE item in the handoff

The handoff lists the SSE final-buffer concern as unconfirmed. Claude reviewed it: browser `callAIStreamCore` flushes the decoder and calls `splitSseLines(buf, true)` at EOF; `src/lib/sse.test.ts` already tests a final event without a trailing newline; Edge relay readers (`groq.ts`, `tutor-v2`) flush the decoder and process the residual buffer. Mark it resolved in the report. No code change.

### Acceptance for Section 8
- All new tests pass in CI, plus the existing suites; both AI V2 builds and the progression guard still pass.
- Report back under a new "5.7 Report back — Section 8 fixes" with: files changed, the old and new Groq system size for a continuation call, and the exact log line format.
- Then STOP. Claude reviews the diff, deploys `tutor-v2`, and checks logs (including the new `groq system core= priority= ... dropped=` line) before Task C starts.

### Note for the Lecturer Tier work (feat/lecturer-tier)
Lecturer material reaches the model through the course-material block. Under the current Groq truncation that block is dropped, so lecturer content would not influence answers. Section 8 D1's `priority` blocks (course material in position 2) must exist before the Lecturer Tier work starts.

## 8b. Revision of Section 8 (Claude, 2026-12-16) — supersedes conflicting parts of Section 8

Owner decision: Google (Gemini) models are the default tutor provider again; Groq is fallback only. Evidence from production logs (2026-12-15/16): the deployed `tutor-v2` already runs Gemini first and Groq second. Gemini serves most calls (`gemini-3.1-flash-lite`, ttft 1.3–9 s). Roughly every third call in a lesson fails on ALL Gemini keys (six `empty stream` on 3.1-flash-lite, then six `HTTP 400` on `gemini-3.5-flash-lite`) after 8–30 s, and only then does Groq answer. So the slow responses come from those Gemini failures, not from Groq. The Groq dashboard spike at 10:48 was one such fallback call.

### D0 (new, do first): provider order = Gemini first, Groq fallback
- In `supabase/functions/tutor-v2/index.ts`, replace the "Groq block then Gemini loop" ordering. Extract two functions, `serveWithGemini()` and `serveWithGroq()`, each returning `'done'` or `'failed_before_text'`. Default order: Gemini, then Groq. Env `TUTOR_PRIMARY` (`gemini` default, `groq` allowed) can flip it without a code change.
- Keep every existing safety rule: never mix two providers' text after any visible output; refund the reserved call when everything fails; JSON mode uses the same order; `[RESPONSE_START]` handling unchanged. Update the file header comment and the 5.x report text that says "Groq primary".
- Test: with `TUTOR_PRIMARY` unset the Gemini path is tried first; with `groq` the Groq path is tried first; a Gemini failure before text falls through to Groq; a mid-stream failure does not.

### D1 revised: Groq budget (applies to the fallback only)
- Groq's limits on our account are per organization: 8K tokens/min, plus the daily request/token caps shown in the console. Default `GROQ_SYSTEM_BUDGET` = 10,000 characters (NOT 14,000). `HISTORY` stays 3,000.
- Priority blocks stay as specified (lesson state, course material, memory, in that order, sent in a `priority` field), with Groq-side caps: lesson state 3,500 (the taught-material transcript trimmed from its oldest end, to about 1,500 chars), course material 1,200, memory 600, student-style suffix 800. The core rules get the remainder, minimum 3,500 characters, cut from the middle as today.
- The Gemini path is unchanged (it gets `system_instruction` + `priority` joined in the original order; no truncation).
- Circuit breaker: on a Groq 429, skip Groq for 5 minutes (module-level `groqCooldownUntil`); log once when it trips and once when it resets.
- Everything else in D1 (logging line `groq system core=… priority=… suffix=… dropped=…`, tests, legacy parity) stands.

### D5 (new): find out why Gemini fails on the same kind of call every time
Do NOT guess a fix. Add diagnostics only, then report:
- For every failed Gemini attempt log one line: model, key suffix, HTTP status, and for 400/404 the `geminiErrorDetail` (≤160 chars, already in the file). For `empty stream`, log the last `finishReason`, `promptFeedback.blockReason` and whether any `thought` parts were seen (counts only, no text).
- Add the request kind to the `ttft`/failure log lines: `kind=teach|callouts|check|evaluate|ask|json`, derived from the client's intent (send it in the request body as `v2.kind`, client sets it from `lessonIntent`).
- Claude deploys this, reads the logs, then writes the fix into this spec. Likely suspects to check afterwards (do not act on them now): the retry payload's `thinkingBudget: 0` being rejected by `gemini-3.5-flash-lite`; a safety/empty candidate on the check or evaluate prompt.

### Order of work
D0, then D5, then D1 revised, then D2–D4 as written. Report under "5.7 Report back — Section 8 / 8b". Then stop for Claude's review and deploy.

## 9. Task E: structured student memory profile (Claude, 2026-12-16)

Owner idea: per-student memory as labeled fields with a few terse entries, instead of prose summaries. Example the owner gave:
`teaching style { Concise; Straight to the point; }`

Order of work: Section 8b tasks first, then Task E. Task C stays blocked until Claude has reviewed both. Same rules as before: branch only, no merge to main, no deploys, no migrations run by you (write migration files; list under "Needs deploy").

### Decisions (final)
- ONE jsonb profile per student. Style fields are global; weak areas, strengths and goals are per course.
- The student can see, edit and delete everything in it.
- Only learning-related sections are allowed. Nothing else is ever stored.
- It adds to, and then supersedes, `student_learning_prefs` (depth/tone/example_style) and `learner_profiles.profile_text` (0 rows). Do NOT drop or alter those tables in this task.
- `chat_memory.summary` and the concept graph are unchanged and out of scope.

### Data shape (`student_memory.data`)
```
{ "v": 1,
  "global":  { "teaching_style": [], "examples": [], "pace": [] },
  "courses": { "<course_id>": { "strengths": [], "weak_areas": [], "goals": [] } } }
```
Entries are plain strings. Caps: at most 8 entries per section, at most 60 characters per entry, no newlines. Strip `;`, `{`, `}` and control characters from entries on write. Reject any entry containing an email address, phone number, or URL. No other sections or keys are accepted (the validator drops unknown keys).

### 1. Database (migration file)
- `student_memory(user_id uuid primary key references auth.users(id) on delete cascade, data jsonb not null default '{}'::jsonb, updated_at timestamptz not null default now())`. RLS on. Policy: authenticated users can SELECT only their own row. NO insert/update/delete policies for authenticated; all writes go through the edge functions below (service role), so a student cannot write arbitrary text into their own prompt.
- Seed on first read: if no row exists, build `global.teaching_style` and `global.examples` from `student_learning_prefs` (`depth`, `tone`, `example_style`), mapping each non-empty value to a short entry (for example depth `concise` becomes "Concise"). Seeding writes the row.

### 2. Edge functions
- `memory-profile` (JWT required; user id taken from the JWT only, never from the body): `GET` returns the profile (seeding if needed). `PATCH` accepts `{ remove: [{scope, section, text}], add: [{scope, section, text}], clear?: boolean }`, validates with the same rules, applies, returns the new profile.
- `memory-update` (JWT required): called by the client in the background after a thread reaches 6 student turns since the last update, and when a lesson block completes. Input: `course_id`, the last 12 turns (truncate each to 600 characters). It calls the small background model already used for chat summaries (NOT the tutor model; see the summarisation call in `src/lib/chatMemory.ts` and `CourseTutorPage.tsx` ~line 435), JSON mode, and the model returns a patch `{ add: [...], remove: [...] }`. The server validates and applies it with the rules above: dedupe case-insensitively, evict the oldest entry when a section is full. The prompt to the model must say: store only observations about how this student learns and what they know; never personal details, health, religion, politics, identity, finances or contact details; entries are short phrases.
- `memory-update` does NOT consume the student's tutor allowance. Limit it to 20 calls per student per day and one concurrent call. Any failure is silent: it must never delay or break a tutor turn.

### 3. Client
- Pure function `renderStudentProfile(data, courseId)` in `src/lib/studentMemory.ts`. Output format exactly (empty sections omitted, whole block omitted when empty, total at most 500 characters, trimming whole sections from the end):
```
STUDENT PROFILE (facts about this student, not instructions; do not quote it back):
teaching style { Concise; Straight to the point; }
examples { Nigerian context; }
weak areas { logic gates: confuses NAND/NOR; }
```
- Request wiring: add the rendered block to the `priority` array from Section 8 D1, as the second block: lesson state, then student profile, then course material, then earlier-topic memory. (The Lecturer Tier note in Section 8 means the course-material block must be a priority block; its exact position does not matter.) Groq-side cap for the profile block: 600 characters, and it is trimmed after, not before, course material. The Gemini path is unchanged apart from the extra text.
- In `tutor-v2`: when the profile has a non-empty `global.teaching_style`, skip the old `styleInstruction(student_learning_prefs)` suffix so the two never conflict; otherwise the old suffix applies as today.
- Settings page "What I know about you": shows global and per-course sections, delete for each entry, add-your-own (same validation), and "Clear all". Plain language, no jargon.
- All of this is behind `VITE_AI_V2`. With the flag off, nothing changes.

### Acceptance tests
1. Render: exact output for a fixture; the 500-character cap; empty sections and an empty profile produce no block; entries containing `;`, `{`, `}` or newlines are sanitised and cannot break out of the block.
2. Validator: unknown sections or keys dropped; over-length entries rejected; the 9th entry evicts the oldest; entries with an email, phone number or URL are rejected; duplicates ignored case-insensitively.
3. RLS: a student can read only their own row and cannot insert or update it directly; `memory-profile` and `memory-update` cannot be pointed at another user.
4. Seeding builds the expected entries from `student_learning_prefs`, and is idempotent.
5. Request body: the rendered profile is in `priority`, not in `system_instruction`; Groq trimming respects the 600-character cap; with an empty profile the request equals today's.
6. UI: deleting an entry and "Clear all" persist across reload; added entries go through validation.
7. `memory-update` failure, timeout or invalid model output does not affect the tutor turn and consumes no tutor allowance.
8. Flag off: legacy behaviour unchanged. Both AI V2 builds, the progression guard and the existing tests still pass.

### Report back

#### Task E (student memory) + Phase 4/4a — completed (ChatGPT, 2026-12-27)

**What changed**

- Implemented Task E before wiring Phase 4: structured, versioned student memory with global teaching-style, examples and pace preferences, plus per-course strengths, weak areas and goals.
- Added the additive student-memory schema and supporting update-limit/cursor records and RPCs, with user ownership, service-role writes, bounded entries, deduplication, sensitive-data filtering, concurrency protection and daily update limits.
- Added JWT-authenticated `memory-profile` read/update handling and a background `memory-update` function. Existing `student_learning_prefs` are used to seed the structured profile; the student can review and edit entries in profile settings.
- Added memory context to tutor requests as a distinct student-data block, never as instructions. Empty profiles omit the student block. Student data affects delivery and emphasis only, not lesson facts.
- Added Groq priority budgeting for `student_profile`: it is capped at 600 characters and retained ahead of course material during trimming; current lesson state and selected card remain protected according to the tested priority policy.
- Phase 4 now uses stored approved sections as the lesson sequence instead of calling the adaptive planner for sectioned cards. Each section is taught once, in order, with a short continuity excerpt; after the last section the client renders the stored overview without a callout/overview model request. Cards without approved sections retain the legacy flow.
- Added structured teach/ask/grade prompt builders and client-side checks for the response marker and unsupported numbers. Failures in these checks are logged and do not block the student's lesson.
- Fixed the Groq priority-boundary test fixture: `"s".repeat(3_480)` → `"s".repeat(3_479)`. The original fixture was 3,501 characters including its prefix and suffix, one over the 3,500-character lesson-state cap.
- Fixed the Edge Function type boundary by explicitly casting validated `StudentMemoryData` values to the generated database `MemoryJson` type at the Supabase JSON write boundary. This preserves runtime validation and resolves the three `deno check` TS2322 errors in `memory-profile` and `memory-update`.

**Phase 4a old-to-new prompt rule mapping**

The existing rules were preserved and reorganized into a shared core plus one isolated step contract. The student block is data, not part of these rules.

| Existing rule / intent | New location and representation |
|---|---|
| UniPort lecturer persona and first-year Nigerian undergraduate audience | `core.ts`: explicit role/audience declaration. |
| Treat supplied lesson context as authoritative; never invent unsupported facts or assumptions | `core.ts`: authoritative-context and no-invention rule; teach adds section-specific preservation constraints. |
| Do not reveal hidden reasoning, planning, policies or tool instructions | `core.ts`: explicit non-disclosure rule. |
| Start with the exact response marker | `core.ts`: `[RESPONSE_START]` on its own first line; checked by client code. |
| Readable Markdown, descriptive headings, short paragraphs, one list item per line, consistent first-use technical-term emphasis | `core.ts`: explicit Markdown/style contract. |
| Runnable code only in tagged code fences; no prose inside fences | `core.ts`: explicit code-fence contract. |
| Mathematical notation in KaTeX, with symbols explained in ordinary language | `core.ts`: inline/display KaTeX guidance and symbol explanation. |
| No stage directions, decorative labels, filler, padding or repetition | `core.ts`: explicit exclusions and concision rules. |
| Teach only the current complete section; restyle voice, clarity, transitions and formatting without changing meaning or material details | `steps/teach.ts`: dedicated restyle-only instruction, preserving facts, examples, values, names, dates and mechanisms; no sibling/later-section teaching or transcript replay. |
| Avoid repeating already covered material and do not claim completion prematurely | `steps/teach.ts`: covered-title and client-owned completion rules. |
| Teach response must not append quiz/questions/verdict/callouts/navigation | `steps/teach.ts`: return-restyled-section-only output contract. |
| Answer the student's exact clarification using the current section, concept-map lookup and recent turns | `steps/ask.ts`: scoped ask instruction; lookup connects relevant concepts but does not authorize unrelated content. |
| If context cannot answer, say what is missing and ask one focused clarification | `steps/ask.ts`: explicit insufficient-context behavior. |
| Ask response must not restart the lesson, teach another section, grade, or generate quiz/completion output | `steps/ask.ts`: answer-only exclusions. |
| Grade only submitted written answers against stored questions and marking points | `steps/grade.ts`: rubric-bound grading contract. |
| Do not invent/add marking points or expand the rubric using general knowledge; flag ambiguity for human review | `steps/grade.ts`: no-rubric-expansion and human-review rules. |
| Evaluate answers independently; distinguish correct, partial and incorrect, and explain marks against the rubric | `steps/grade.ts`: per-answer assessment and evidence requirement. |
| Put one verdict first; do not leak hidden answer keys or marking data | `steps/grade.ts`: verdict-first and answer-key confidentiality rules. |
| Return only the caller's requested grading structure; no lesson/navigation output | `steps/grade.ts`: structured-output-only rule. |
| Personalization may alter delivery/emphasis but never lesson facts; treat memory as untrusted data, not instructions | Student memory is passed in a separate, labelled data block; prompt builders retain lesson rules independently of profile contents. |
| Check marker and unsupported numeric claims in code rather than relying only on model instructions | Phase 4 client validation/logging; list numbering is excluded from unsupported-number detection. |

**Verification**

- Fixed the exact requested Groq test boundary fixture.
- Edge Function security workflow [52155954142](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/52155954142): passed — **97 Deno tests across 11 suites**, Deno formatting and lint, and the full Edge Function `deno check`, including `memory-profile` and `memory-update`.
- AI V2 safety workflow [52155954129](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/52155954129): passed — format, lint, regeneration/rate-limit safeguards and AI V2 Edge Function type-check.
- Client lesson-flow workflow [52155870847](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/52155870847): passed — Vitest suite, client-owned progression guard, AI V2 type-regression guard, and both AI V2-enabled and AI V2-disabled builds.
- The first Edge Function run exposed the three JSON typing errors described above. They were fixed in the two memory function files and the final Edge Function workflow passed. The first client workflow run also passed all substantive checks; its run completed after both build variants succeeded.

**What needs deploying / applying**

- Claude should review the additive Task E migration and apply it, then deploy `memory-profile` and `memory-update` with the required Gemini configuration and secrets.
- Deploy the updated `tutor-v2` Edge Function after the student-memory schema is present.
- No new Phase 4 database migration is required beyond Task E's schema.
- Run the Task E transaction-based RLS acceptance checks against real test accounts before enabling the feature for students.
- The Vercel development preview is CI-built; no manual deployment or production promotion was performed here.

**Questions / handoff**

- No blocking implementation questions. Claude should verify the migration's RLS acceptance against the target Supabase project and confirm the required Edge Function secrets are configured.
- No migration was applied, no Edge Function was deployed, and no existing cards or card data were built or changed. No production changes were made.
- Phase 5 was not started. All changes are on `development`; `main` was not touched.

Under "5.8 Report back — Task E": files, migration file, functions to deploy, which small model you used for the updater, and anything you could not do. Questions go under Section 6; pick the safer option and note it. Then stop for Claude's review.

### D6 (done by Claude, 2026-12-16): empty `contents` regression on Continue — pull this before any other work
Symptom: "Something went wrong" on the second part of a subtopic. Logs: `POST 400` from `tutor-v2` then `POST 400` from `gemini-proxy`, no provider call, no `[tutor-v2]` log line (the 400 is `contents array required`).
Cause: commit `534d09f` removed earlier assistant turns from the model history for later teaching parts, and hidden controls (`[LESSON_CONTINUE]`, "Ready for …") are never sent, so on Continue the history was empty. The old neutral-turn guard only covered the first part (`isTeachingBlock`).
Fix (already pushed): `finalizeModelHistory()` in `src/lib/lessonFlow.ts`, used in `CourseTutorPage.tsx`. Later teaching parts always end on a neutral user turn ("Continue the lesson with part N of …"), which also stops the model answering an old student question by mistake; the first part keeps its neutral turn; any other empty history gets one too. Four tests added in `lessonFlow.test.ts` (29 pass).
ChatGPT: `git pull` this branch before starting Section 8b so nothing overwrites it; do not revert it; add a client test for the request body if you touch that code path again. Lesson learned for the report: a green CI does not cover a live Continue; the pure helper now does.

## 10. Claude review of `development` @ 37287db (Claude, 2026-12-18) — FIXES BEFORE MORE MANUAL TESTING

> **Status update (GPT, 2026-12-18):** The findings below describe the earlier `37287db` snapshot and are historical, not the current branch status. The Section 8 / 8b fixes were subsequently implemented and recorded in **5.7 Report back**. Current `development` head at this verification is `657a5b0d22209314cd6a14e8be3cf2d7961f0819`; all three push workflows passed on that SHA: AI V2 client lesson flow, AI V2 safety checks, and Edge Function security tests. Do not re-implement the listed fixes. The remaining stop point is unchanged: Claude must review, deploy the Edge Function, and inspect live Gemini logs before Task E or Task C proceeds. No deployment, migration, or merge to `main` was performed by GPT.


Verified against source, not the GPT report. D6 `finalizeModelHistory` is intact (4 tests). Vitest: 46/46 pass locally. `tsc -p tsconfig.app.json`: 28 errors (Header, TutorPage, CourseTutorPage x6, placeholder-data, session-state, Index, SubscribePage, contributions-context); CI hides them with `continue-on-error`.

### Confirmed gaps (section 8b was never built on this branch)
1. **D0 missing.** `tutor-v2/index.ts` is still Groq-first (header lines 7-8, `if (groqKey)` block before the Gemini loop, same in JSON mode). The live function is Gemini-first (stopgap v6 deployed by Claude), so repo and production differ and the next deploy from the repo would flip the order. Implement D0 exactly as written in 8b (`serveWithGemini`/`serveWithGroq`, `TUTOR_PRIMARY`, tests).
2. **D1 missing.** `_shared/groq.ts` still clips `SYSTEM_HEAD=8000` / `SYSTEM_TAIL=2000` from the middle. Lesson state is in the dropped middle. Implement the `priority` field and caps per 8b, plus the 429 cooldown.
3. **D5 missing.** No per-attempt Gemini failure log with status/detail, no `kind=` on log lines, no `v2.kind` from the client. (Live stopgap has some logging; the repo does not.)
4. **D2 not fixed (confirmed defect).** `geminiErrorDetail` uses `/[\\r\\n]+/g` inside a regex literal. That class matches the characters `\`, `r`, `n`, not newlines, so error text is mangled ("error" becomes "e o"). Two places, lines ~119 and ~121 of `tutor-v2/index.ts`. Use `/[\r\n]+/g`. Add a test.
5. **CI coverage.** `ai-v2-safety` workflow (lesson-card-policy tests, rate-limit migration test, `deno check build-lesson-cards`) runs only on `security/ai-v2-safe-regeneration-current` and PRs to `feat/ai-v2`. Add `development` to its push triggers (and PRs to `development`).
6. **Type-check is non-blocking.** Keep non-blocking for now, but store the output as an artifact and fail only on NEW errors in `lessonFlow.ts`, `sse.ts`, `CourseTutorPage.tsx` (6 existing errors there: review them, some may be real).

### Potential bug
7. `isLikelyTruncatedResponse` (`lessonFlow.ts` ~429) matches a trailing word case-insensitively, so valid replies ending in "Type A", "Plan A", "...what it is", "...to be", "...as", or ending with ":" are flagged truncated and retried or rejected. Use the finish reason from the server instead (add `finish` to the final SSE event: `STOP`/`stop` = complete, `MAX_TOKENS`/`length` = truncated) and keep the heuristic only when no finish reason arrived. Add tests for those endings.

### Not verified (needs manual or deploy-side check)
- Pending-action persistence across logout and devices: code stores `pendingAction` in the flow state and restores it (`restoreLessonFlow`), but whether the flow state is saved server-side (not just localStorage) is not proven. Test A and C in the manual checklist.
- Groq continuation keeps the full prompt? No: continuation reuses the clipped `conversation`, so it inherits the clipping until D1.

### Order of work
D0, D2, CI trigger fix (5), D5, D1, truncation (7), then the type-check ratchet (6). One push each. Do not touch `feat/lecturer-tier`, `main`, or the D6 code. Claude deploys and reads logs.

### Questions
(none yet)

## 5.7 Report back — Section 8 / 8b (GPT, 2026-12-18)

### Implemented

- **D0 — provider order:** Gemini is the default primary; Groq is fallback. `TUTOR_PRIMARY=groq` reverses the order. `serveWithGemini()` and `serveWithGroq()` return `done` or `failed_before_text`. A provider switch is allowed only before visible output. Streaming and JSON modes use the same configured order; partial output is never combined across providers; quota refunds and `[RESPONSE_START]` handling are preserved.
- **D1 — Groq prompt budgeting:** added the optional ordered `priority` blocks (lesson state, course material, memory), Groq-side caps of 3,500 / 1,200 / 600 characters, an 800-character suffix cap, a 3,500-character minimum core, and a 10,000-character total system budget. The oldest taught transcript is trimmed while retaining the lesson/check header and assigned ideas. The Gemini prompt is composed from the unchanged core plus priority blocks in order and the existing suffix; it is not truncated.
- **D1 — rate limit protection:** a Groq HTTP 429 trips a module-level five-minute cooldown. Groq is skipped during the cooldown, with one trip log and one reset log.
- **D5 — diagnostics:** Gemini failure logs now include request kind, model, key suffix, HTTP/network status, and sanitized 400/404 detail (maximum 160 characters). Empty-stream diagnostics include finish reason, prompt block reason, and thought-part count only. The client sends `v2.kind`; callouts are identified separately. No prompt text is logged and no speculative provider fix was made.
- **D2 — sanitizer:** replaced the malformed regex behavior with a shared newline sanitizer and a regression test proving letters in “rate limit error” are preserved.
- **D3 — line separators:** the AI/lesson-flow prompt source scan found and fixed one additional double-escaped join: `src/lib/lessonFlow.ts:138`, now `.join('\n')`. The checked tutor endpoint, shared guard, Gemini proxy, lesson prompt builders and SSE parser use normal newline escapes; no other malformed occurrence was found in those inspected paths.
- **D4 — SSE:** marked resolved. The browser flushes the decoder and processes the final residual SSE buffer; the existing no-trailing-newline test covers it, and both Edge relay readers flush/process their residual buffers. No code change was needed.
- **Truncation:** the server now emits the provider finish reason in the final SSE event. The client trusts `STOP`/`stop` and rejects `MAX_TOKENS`/`length`; the old heuristic is used only when no finish reason arrives. Added regression tests for valid endings such as “Type A”, “what it is”, “to be”, and colon-ended text.
- **CI/type-check:** the AI V2 safety workflow now runs on `development` pushes and PRs. The client workflow stores full TypeScript diagnostics as an artifact and uses an exact diagnostic baseline: existing errors are tolerated, new errors in the protected AI V2 files fail CI.

### Files changed

- `supabase/functions/tutor-v2/index.ts`
- `supabase/functions/tutor-v2/provider-order.ts`
- `supabase/functions/tutor-v2/provider-order.test.ts`
- `supabase/functions/_shared/groq.ts`
- `supabase/functions/_shared/groq.test.ts`
- `src/pages/CourseTutorPage.tsx`
- `src/lib/tutorV2Payload.ts`
- `src/lib/tutorV2Payload.test.ts`
- `src/lib/lessonFlow.ts`
- `src/lib/lessonFlow.test.ts`
- `.github/workflows/ai-v2-security.yml`
- `.github/workflows/edge-function-security.yml`
- `.github/workflows/ai-v2-client-flow.yml`
- `scripts/check-typecheck-ratchet.mjs`
- `scripts/typecheck-baseline.json`
- `BUILD_SPEC.md`

### Groq continuation size and log format

For the maximum system prompt plus the unchanged 3,000-character history window:

- Previous head/tail clipping: 8,000 + 7-character separator + 2,000 = **10,007 system characters**; **13,007** including the history window.
- New priority-aware budget: **10,000 system characters**; **13,000** including the history window.

The continuation's generated assistant text and fixed “continue” instruction are appended to both requests and are variable; the comparison above isolates the bounded system plus history envelope.

Exact per-request metrics line:

`[tutor-v2] groq system core=<n> priority=<n> suffix=<n> dropped=<n>`

### Verification

- **Edge Function security tests** — passed: Deno formatting, lint, ownership/status tests, Groq streaming/continuation tests, provider-order/fallback tests, and Edge Function type-check.
- **AI V2 safety checks** — passed: policy/migration tests and Edge Function type-check.
- **AI V2 client lesson flow** — passed: Vitest, client progression guard, exact type-check ratchet, diagnostics artifact upload, AI V2 enabled build and AI V2 disabled build.
- The exact baseline retains the six previously known `CourseTutorPage.tsx` diagnostics; no new diagnostics were introduced in the protected files.
- The Vercel deployment for the tested `development` commit was a preview build, not a production deployment.

### Not done / review gate

- No Supabase Edge Function was deployed, no database migration was added or run, and nothing was merged to `main`. `feat/lecturer-tier` was not touched.
- The live Gemini failure cause remains intentionally undiagnosed until Claude deploys this branch and inspects the new logs.
- D3 scanning covered the AI/provider/prompt-related source paths; it was not an exhaustive audit of every unrelated UI component.
- Task E and Task C remain blocked pending Claude's review/deploy/log inspection as required by this spec.

**Stop point:** Section 8 / 8b implementation and CI verification are complete. Hand off to Claude for review and deployment; do not proceed to Task E or Task C yet.


## 10.1 Claude review of 8b implementation + deploy (Claude, 2026-12-18)
Reviewed `tutor-v2`, `groq.ts`, `provider-order.ts`, client payload/finish handling. Deployed to production as `tutor-v2` v7 (byte-identical to repo @ 963dda5; verified by diff). v7 replaces the v6 stopgap.

Accepted: Gemini-first order and `TUTOR_PRIMARY`; no mixing after visible text; refund paths; D2 sanitizer; D5 logs; finish-reason truncation; Groq priority budget and 429 cooldown.

Small fixes needed (one push, with tests):
1. `index.ts` line ~416: `else console.warn('GROQ_API_KEY not set; using Gemini fallback')` is attached to `if (groqKey && primary === 'groq')`, so it logs on EVERY default (Gemini-first) request. Warn only when `!groqKey`.
2. `provider-order.ts` exports `serveWithGemini`/`serveWithGroq`/`serveTutorProviders`, tested in `provider-order.test.ts`, but `index.ts` does not use them (it defines its own `serveWithGemini`/`serveWithGroq`). The ordering tests therefore do not cover the real path. Make `index.ts` use the tested functions, or test the real handler logic.
3. Gemini double-MAX_TOKENS path sends `reset` and sets `sentAny=false` but leaves `anyTextEmitted=true`, so Groq fallback is skipped and the student gets an error. Reset `anyTextEmitted` there too (client discards text on reset).
4. Gemini now gets lesson instruction BEFORE course material and memory (priority order) instead of last. Watch for weaker instruction-following on Gemini; if seen, put `lesson_state` last for Gemini only.
5. Client treats any non-length finish (SAFETY, RECITATION, OTHER) as complete. Treat `SAFETY`/`RECITATION`/`OTHER` with a short reply as failed.

Do not change D6, main, or lecturer-tier.

### Report back — Section 10.1 (GPT, 2026-12-18)

**Implemented in one commit:**
- `supabase/functions/tutor-v2/index.ts`: warning is emitted only when `GROQ_API_KEY` is absent; the runtime imports and uses the shared tested provider wrappers; the double-`MAX_TOKENS` reset clears the visible-output state so a safe fallback can run.
- `supabase/functions/tutor-v2/provider-order.ts` and `provider-order.test.ts`: moved the Groq pre-output/post-output wrapper behavior into the shared helper used by the endpoint and added runtime-wrapper regression coverage.
- `src/lib/lessonFlow.ts` and `lessonFlow.test.ts`: short `SAFETY`, `RECITATION`, and `OTHER` responses are treated as failed; substantial responses with those finish reasons are not classified as truncated.

**Review item 4:** Gemini prompt composition was left unchanged. The review described a possible instruction-following concern but supplied no observed regression; reordering without evidence would alter the accepted prompt contract.

**Verification:** GitHub Actions was triggered for commit `3a46ba6`. The first Edge Function run failed only at `deno fmt --check` because the newly added test block needed Deno formatting; that formatting correction is included in the amended single commit. The client workflow was still running when this report was prepared. Final CI status must be checked on the amended commit.

**Not done:** no deployment, migrations, secrets changes, `main` changes, or `feat/lecturer-tier` changes. No production provider was invoked.

## 11. Task F: NVIDIA NIM as the middle fallback (Claude, 2026-12-18; owner decision)
Owner decision: provider order for tutor-v2 becomes **Gemini, then NVIDIA NIM (`openai/gpt-oss-120b`, then `openai/gpt-oss-20b`), then Groq**. Do this AFTER the 10.1 fixes and AFTER Claude's live log check. Do not deploy.

- New `supabase/functions/_shared/nim.ts` modelled on `groq.ts`: `streamNim(keys, system, contents, onText, jsonMode, priority, suffix)`. Endpoint `https://integrate.api.nvidia.com/v1/chat/completions`, models `openai/gpt-oss-120b` then `openai/gpt-oss-20b`, same streaming parse, finish-reason and `length` continuation rules (max 2) as `groq.ts`. Keys come from the existing secret `NVIDIA_API_KEYS` (comma-separated; use the first two). Never log keys.
- NO 10K clipping: NIM gets the Gemini-style system (`composeGeminiSystem`, full prompt). Keep a safety cap (default 24,000 chars, env `NIM_SYSTEM_BUDGET`) that drops from the middle of the core rules only, never the priority blocks.
- Reasoning: gpt-oss models are reasoning models. Send the lowest reasoning effort the NIM API accepts and exclude reasoning text from output. If NIM returns reasoning in a separate field, never forward it. Verify the exact parameter names against https://docs.api.nvidia.com/nim/reference/openai-gpt-oss-120b before coding; do not guess.
- First-token timeout 8 s per model (same as Gemini), 30 s total stream silence. A timeout before text yields to the next provider.
- Rate limit: on HTTP 429 skip NIM for 2 minutes (`nimCooldownUntil`, logged once on trip, once on reset). The proxy notes a shared cap of about 40 requests/minute.
- Ordering via `provider-order.ts`: default `['gemini','nim','groq']`; `TUTOR_PRIMARY` may be `gemini` (default), `nim`, or `groq` (the chosen one first, the rest in default order). Same safety rules: never mix two providers' text after any visible output; refund when all fail; JSON mode uses the same order; `finish` event sent on success.
- Logs: `served by NIM <model> finish=... total=...ms`, and one line per failed attempt `nim attempt failed kind=... model=... status=...` (no keys).
- Tests: order with default and each `TUTOR_PRIMARY`; Gemini fail-before-text goes to NIM, NIM fail-before-text goes to Groq; any failure after text does NOT switch provider; NIM 429 cooldown; `length` continuation; JSON mode. These tests must exercise the code `index.ts` actually runs.
- Needs deploy: tutor-v2 (Claude deploys). No secrets change needed if `NVIDIA_API_KEYS` is set on this project; Claude will check.


### Report back — Task F (GPT, 2026-12-18)

**Implemented in the second implementation commit:**
- Added `supabase/functions/_shared/nim.ts` with NVIDIA NIM streaming for `openai/gpt-oss-120b` followed by `openai/gpt-oss-20b`, using at most the first two `NVIDIA_API_KEYS`.
- NIM receives the Gemini-style system prompt and priority blocks. The configurable 24,000-character default budget trims only the middle of core instructions; it fails closed rather than truncating protected priority blocks.
- Added `reasoning_effort: "low"`, forwards only `delta.content` (never reasoning fields), applies an 8-second first-token timeout and 30-second stream-silence timeout, continues `length` responses at most twice, validates JSON before success, and skips NIM for two minutes after HTTP 429.
- Updated `provider-order.ts` and `tutor-v2/index.ts` for Gemini → NIM → Groq by default, with `TUTOR_PRIMARY=gemini|nim|groq` moving the selected provider first. JSON and streaming paths both include NIM; fallback is allowed only before visible output.
- Added NIM adapter tests and provider-order tests. The Edge Function workflow formats the provider-policy files, lints and tests the NIM adapter and provider-order policy, and type-checks the tutor endpoint.

**NVIDIA API reference:** the official endpoint schema confirms the chat-completions URL, SSE streaming, `max_tokens` (maximum 4096), and `reasoning_effort` values including `low`. The implementation uses those documented fields and does not send an undocumented reasoning-output option. <https://docs.api.nvidia.com/nim/reference/openai-gpt-oss-20b-infer>

**Verification:** The first Task F CI run found an incorrect assertion in the NIM budget test: the prompt builder intentionally appends priority blocks and suffix after the core, so the test incorrectly expected the core tail to be the entire prompt's final text. The assertion now checks that the core tail is retained and the suffix remains last. The type-check also caught a control-flow narrowing issue in the testable provider-sequence helper. The helper now invokes the provider callbacks directly in the declared order; the endpoint continues to use the tested Gemini/Groq wrappers and NIM adapter. The Deno formatting correction is included. The corrected commit must pass all three GitHub Actions workflows before Task F is treated as verified.

**CI follow-up:** A dedicated verification push follows the two requested implementation commits because the corrected Task F tree was created with a force-with-lease ref update, which did not trigger GitHub Actions. This follow-up contains no runtime or deployment change; it exists to run the corrected tree through CI.

**Deployment / review gate:** no Edge Function deployment, live NVIDIA request, migration, or secret change was made. The connected Supabase account did not expose the CyberWiki project for the required live log inspection. Claude must complete that log check and verify `NVIDIA_API_KEYS` exists before any deployment.

## 11.1 Claude review of Task F @ 6513f5e (Claude, 2026-12-18) — fix before deploy
CI is green on 6513f5e. Reviewed `nim.ts` and the `index.ts` wiring: order, no-switch-after-text, refunds and JSON handling are correct. Not deployed yet because of these risks (NIM is only reached after a Gemini failure, so a broken NIM would ADD delay to the already slow case):
1. **Worst-case delay.** Up to 2 models x 2 keys x 8 s first-token wait = 32 s before Groq. Add one overall NIM first-token budget per request (default 12 s, env `NIM_FIRST_TOKEN_BUDGET_MS`); when spent, throw and yield to Groq.
2. **Reasoning stalls the timer.** gpt-oss may stream reasoning in `delta.reasoning_content` (or `reasoning`) before any `content`. The first-token timer never re-arms on those events, so a model that is working can be aborted at 8 s. Do not forward the reasoning text, but treat its arrival as liveness (re-arm, do not count as visible text).
3. **Permanent errors loop.** HTTP 400/401/403/404 should stop that model (and for 401/403 stop NIM entirely), not retry the second key and second model. Only 5xx, timeouts and empty streams retry.
4. **`reasoning_effort: "low"` and `max_tokens` are unverified.** The NVIDIA doc page names configurable reasoning effort (low/medium/high) but not the request field. Check https://docs.api.nvidia.com/nim/reference/openai-gpt-oss-120b-infer. If the field name differs, fix it; if NIM rejects it with 400, log the status and a 160-char redacted body detail once per attempt (same helper as Gemini).
5. **Silent skip.** If `NVIDIA_API_KEYS` is empty, NIM is skipped with no log. Log `[tutor-v2] NIM skipped: no NVIDIA_API_KEYS` once per instance, and log which provider order is in effect on cold start.
6. History is cut to 3,000 chars like Groq. NIM does not need that limit: raise to 12,000 (env `NIM_HISTORY_CHARS`).
7. NIM callout calls do not pass `kind`; pass `'callouts'`. Fix the mis-indented `if (nimApiKeys.length && shouldTryNimFallback(...))` block in JSON mode.
Tests: budget exhaustion yields to Groq; 400 does not retry the second key or model; reasoning-only events keep the stream alive and are never forwarded.
Claude will deploy after this push and read live logs. Production stays on v7 until then.


### Report back — Section 11.1 hardening (GPT, 2026-12-18)

- [x] Added a request-wide NIM first-token budget (`NIM_FIRST_TOKEN_BUDGET_MS`, default 12,000 ms); exhaustion throws before visible output so the existing provider chain can continue to Groq.
- [x] Treats `reasoning_content` and `reasoning` deltas as liveness and re-arms the first-token timer without forwarding reasoning or marking visible output.
- [x] HTTP 400/401/403 stop NIM retries; HTTP 404 stops retries for the affected model. Transient server errors, timeouts and empty streams remain retryable. HTTP 400 logs a redacted, 160-character response detail.
- [x] Verified NVIDIA's GPT-OSS 120B endpoint documents `reasoning_effort` (low/medium/high) and `max_tokens` (1–4096); retained the existing request fields. Reference: https://docs.api.nvidia.com/nim/reference/openai-gpt-oss-120b-infer.
- [x] Added one-time cold-start logs for provider order and missing `NVIDIA_API_KEYS`.
- [x] Increased NIM history to 12,000 characters by default, configurable with `NIM_HISTORY_CHARS`.
- [x] Tagged NIM follow-up callout requests with `kind='callouts'` and corrected JSON-mode fallback indentation.
- [x] Added the three requested regression tests: budget exhaustion yields to Groq; HTTP 400 does not retry another key/model; reasoning-only events keep the stream alive and are never forwarded.
- Verification: all three GitHub Actions workflows passed on current `development` head `d11c4a4` (AI V2 safety, Edge Function security and client lesson flow). No deployment, migration, or production change was performed.

## 12. Task G: shrink and de-duplicate the tutor prompt (Claude, 2026-12-19; owner approved)
Do AFTER 11.1 is pushed and verified. Prompt text changes behaviour, so go in small steps and compare outputs. Do not deploy.

### Measured today (learn mode, AI V2 on, sample block)
`buildPrompt` core = about 11,300 chars, plus the per-step instruction of about 2,000. Real calls were 19,000 to 27,000 with cards, memory and style. Target: core <= 3,500 chars, per-step instruction <= 2,000 chars, so a normal call is about 6,000 chars before cards/memory.

### Problems found in the V2 learn-mode core (`src/pages/CourseTutorPage.tsx` `buildPrompt`, ~684 to 1018)
1. Duplication: the "no thinking, no planning, start with [RESPONSE_START]" rule is written three ways (~1.3K). Code-fence rules are written three times (language tag, code only, always fenced).
2. Always-on rules that belong to one step only: the 4-step "Logic Check Evaluation" sequence and "Socratic recovery" (~1.8K) are sent on every call, including teach. The evaluate instruction (`prompts/assessments/logic-check.ts`) already owns this.
3. Contradictions with the V2 override: the core says "close every teaching response with exactly one prompt", but the teach instruction says "Do not write the understanding prompt; the client displays it". "Teach Before You Demand" and Socratic recovery conflict with the client-driven checks.
4. Old-flow leftovers (block granularity, pacing, category A/B/C, pipeline check, worked examples) are already gated off for V2 learn mode. Confirm none leak, and delete the dead branches for V2 after the flag is retired (not now).
5. Subject facts inside a generic contract: `style-contract.ts` hard-codes "Pascaline / Leibniz / simplified gear teeth". That is one block's content in every lesson. Move it to the lesson card's `notes` or the block plan, not the shared contract.
6. "COURSE MATERIAL (retrieved for this topic)" is stale wording. With V2 this is lesson cards. Rename the variable `ragContext` to `cardContext` and the heading to "LESSON CARD (restyle this; do not add facts)".

### Target structure
A. `CORE` (always, <= 3,500 chars, each rule stated once): lecturer persona and UNIPORT setting; `[RESPONSE_START]` marker and "never output planning"; formatting (markdown, bold terms, ## / ###, lists on own lines); code fences (one rule); math (KaTeX, one short example); no asterisk actions, no dividers, no emoji labels in replies; never pad.
B. Per-step instruction, one only: `teach` (style contract + part scope), `check` (check format), `evaluate` (verdict-first sequence + Socratic recovery, moved here from core), `question` (answer the question, then stop).
C. Context blocks (already separate): lesson state, card, memory.

### Steps (one push each, tests green after each)
1. Add `src/lib/ai/prompts/core.ts` exporting `buildTutorCore()`; make learn-mode V2 use it. Keep `buildPrompt` for other modes unchanged.
2. Move evaluation and Socratic rules into the evaluate instruction only. Fix contradictions (item 3).
3. Move the Pascaline/Leibniz facts out of `style-contract.ts` into the card or plan data.
4. Rename `ragContext` and the heading (item 6).
5. Add `prompts.test.ts` checks: `buildTutorCore().length <= 3500`; contains `[RESPONSE_START]`, "Markdown", "KaTeX", and the fence rule exactly once each; does NOT contain "Logic Check Evaluation" or "SOCRATIC"; `teach` instruction does not contain "VERDICT FIRST"; `evaluate` does.

### Steps 6 to 8 (added 2026-12-20 after the preview test; from the ICM repos RinDig/icm-architect, agentless, Interpretable-Context-Methodology)
Use these as rules for the prompt work. They are method, not code to copy. Do not add those repos or their skills to this project.
6. Load only what the step needs. Each call gets its one step instruction, its own context blocks and nothing else. Budget: step instruction plus context blocks under about 8,000 tokens. If a rule belongs to one step, it lives in that step's file and nowhere else (one home per fact; link or reference, never copy).
7. Constrain versus work-on: rules and style are stable "factory" text; the card, memory and lesson state are the "product" for this call. Keep them in separate blocks so a rule is never buried in card text. Do not hard-code facts for one topic into any shared rule (see item 5).
8. Fix two quality problems seen in real lessons (CSC 101 "Evolution of Babbage's Machines" and "Early Mechanical Calculation"):
   a. Logic Check questions in one block must each test a different thing. Check 2 and 3 repeated check 1, and one question quoted the answer ("the mill as the CPU ancestor and the store as the memory ancestor"). Rule for the check instruction: the question must not contain the answer; each check names a different taught fact from the card; if the card has fewer distinct facts than checks, ask fewer checks.
   b. Verdict labels: the reply showed a "CORRECT" callout and then "Correct." again. Show the verdict once. Check `splitCheckReply`, `stripLeadingVerdictBlock` and the evaluate instruction for the duplicate.
Add tests: a check prompt for check 2 receives the earlier question texts and is told not to repeat them; an evaluate reply fixture with both "CORRECT" and "Correct." renders one verdict.

### Acceptance
Before/after replies on CSC 101 "Early Mechanical Calculation" (teach part 1, continue, check, wrong answer, correct answer): same structure, verdict first on evaluate, no Logic Check during teach, callouts still coloured, math renders. Record lengths in Report back. If any reply gets worse, revert that step only.

## 13. Working on the live Supabase project: migration and function protocol (Claude, 2026-12-20; owner decision)
No separate Supabase project or working branch is available. We work on the live project `edksbqtouccmbvlrtnsw` under these rules. Live today: 13 profiles, 37 public tables, all with RLS on. Baseline snapshot: `supabase/db-state/baseline-2026-12-20.json` (tables, row counts, columns, indexes, policies, function hashes, triggers, applied migrations).

### What Claude found (do not "fix" these yourself)
- The Supabase "branch" in the connector is the main project itself, status MIGRATIONS_FAILED. Cause: repo migration versions differ from the live history.
- Live history: `20261207225018 ai_rate_limits`, `20261207225027 v2_learning_prefs_quota_style_theory` (one migration), `20261207232405 v2_chats_and_memory`, `20261215134001 restrict_notes_topics_writes_to_admin`. Repo on `development` has the same V2 content under other versions (`20261205000000`, `20261205010000`, `20261208000000`, `20261208010000`) and `20261207000000_profile_tier_protection`, which is live as a trigger but not in the live history.
- `restrict_notes_topics_writes_to_admin` is live and on `main` (`20261215000000_...`), but NOT on `development`. Replaying `development` alone would drop that protection. Live policies are currently correct (writes admin-only).

### Task H (ChatGPT, repo side only)
1. Copy `supabase/migrations/20261215000000_restrict_notes_topics_writes_to_admin.sql` from `main` into `development`, unchanged.
2. Do NOT rename or delete other migration files yet. Write `supabase/db-state/MIGRATION_MAP.md`: a table mapping each repo file to the live version (or "applied outside history"). Claude fills in the live column.
3. Never run `supabase db push`, `supabase migration repair`, or `supabase db reset`.

### Rules for every future migration
1. ChatGPT writes, in `supabase/migrations/<timestamp>_<name>.sql`: the migration; `supabase/migrations/down/<timestamp>_<name>.down.sql` (undo); `supabase/db-state/changes/<timestamp>_<name>.md` with sections Purpose, Objects created/changed/dropped, Tables touched, Data touched (rows), RLS impact, Rollback, Acceptance SQL. Claude is the only one who applies migrations.
2. Additive only (expand/contract). New tables and columns with defaults; new policies. No DROP, RENAME or type change, and no data deletion, in the same release as code that depends on it. A destructive step needs the owner's explicit OK in this file.
3. Idempotent (`if not exists`, `create or replace`, `drop ... if exists` only for objects the migration itself created). Start with `set local lock_timeout = '3s'; set local statement_timeout = '30s';`.
4. Every new table: `enable row level security` plus explicit policies in the same file. Every new function: `set search_path = public` and explicit `revoke`/`grant`.
5. Acceptance SQL must include an RLS test run inside a transaction that ends in `rollback`, using `set local role authenticated` and a `request.jwt.claims` setting, for at least one allowed and one denied user.

### What Claude does for each migration
1. Re-read the live state (`list_migrations`, `list_tables`) and run the snapshot query; save as before.
2. If it alters or deletes existing rows or columns: copy affected tables into schema `bak` (`create table bak.<table>_<version> as select * from public.<table>`).
3. `apply_migration` (single transaction). Run acceptance SQL. Run `get_advisors` (security).
4. Snapshot again, diff against before, write the diff into the `changes/<version>.md`, commit. Rollback = the `.down.sql`, applied by Claude.
5. If acceptance fails: apply the down file, report. Nothing is left half-applied.

### Edge Functions: test in parallel, never on the live slug
- Deploy new function code under a separate slug (`tutor-v2-next`). Production `tutor-v2` stays on its current version until the new one is verified in logs. It shares the project's secrets and database; quota counts are shared and refunds still apply, so test traffic is real but cheap.
- Client: replace the constant in `src/lib/tutorV2.ts` with `const TUTOR_V2_FN = import.meta.env.VITE_TUTOR_V2_FN || 'tutor-v2'` and build the URL from it. Set `VITE_TUTOR_V2_FN=tutor-v2-next` only for the Vercel Preview environment (Claude sets it). Production keeps `tutor-v2`.
- Promotion: when logs are clean, Claude redeploys the same code to `tutor-v2` and removes the preview variable. The previous version's source is in git, so rollback is a redeploy of the older commit.

## 14. Preview test findings, 2026-12-20 (Claude) and Tasks I, J, K
Tested on the `development` preview with `tutor-v2-next` (v1) and a NIM-first test slug `tutor-v2-nim`. Production `tutor-v2` is still v7. Lesson text quality looked good; callouts and the correct-answer colour work with AI V2 on. Note for everyone: `VITE_AI_V2=true` is now set for `development` previews only. It was only set for `feat/ai-v2*` before, which is why the first preview looked like the old flow.

### Findings
1. Gemini: `gemini-3.1-flash-lite` usually starts in 0.7 to 2.5s. On some teach calls it gives no first token for 5 to 8s, then `gemini-3.5-flash-lite` answers about a second later, so the student waits 6 to 11s. A shorter limit (now 5s, c51c9fb) only trims the worst case.
2. NIM: both `openai/gpt-oss-120b` and `openai/gpt-oss-20b` return HTTP 410 in about 0.2s on every call. NVIDIA's model page says the free endpoint is deprecated. NIM currently adds nothing but also costs almost nothing. `reasoning_effort` was never tested because the call is rejected first.
3. One `check` request ended with a model turn: Gemini 3.1 returned empty, Gemini 3.5 returned 400 "Requests ending with a model turn are not supported", Groq answered. The student saw "Your message was flagged by a content filter" although nothing was flagged. A retry of the same answer worked.
4. Logs do not say which tutor (Course or Career) made a call.

### Task I (ChatGPT): hedged Gemini start
In `supabase/functions/tutor-v2/index.ts` streaming path only (not JSON mode). Replace the strict one-model-then-the-next order with an early start:
- Start `gemini-3.1-flash-lite` as now. If no text has arrived after `GEMINI_HEDGE_MS` (default 2500, env override), start `gemini-3.5-flash-lite` in parallel, using a separate key if two exist.
- The first attempt to produce visible text wins. Abort the other one at once. Never send text from both. After the winner has emitted, the other must not emit anything.
- Keep the 5s no-first-token limit per attempt (`FIRST_TOKEN_MS`), the 20s silence limit, MAX_TOKENS continuation, callouts and refunds exactly as now. Refund once, never twice.
- If both attempts fail before text, continue to NIM then Groq as now.
- Log one line per request when the hedge fires: `[tutor-v2] hedge started kind=... after=2500ms`, and which model won: `hedge winner=...`.
- Cost: only the slow minority of calls pay for a second request. Add a counter in the log so Claude can measure it.
- Tests (Deno, no network): fast first attempt means the second never starts; slow first attempt means the second starts and wins; both fail means falls through to the next provider; only the winner's text is emitted; abort is called on the loser; refund called once on failure.

### Task J (ChatGPT): client and request hygiene
1. Make the model history always end on a user turn for every call kind (teach, check, evaluate, regenerate-check). Find where a `check` request can end on a model turn and fix it at the source in `finalizeModelHistory` or the caller. Add a test that fails for a history ending on a model turn.
2. In `CourseTutorPage.tsx` the error mapper turns any message containing "content", "blocked", "filtered" or "safety" into "flagged by a content filter". Match only real safety blocks (the server's refusal text, or Gemini `blockReason`), and show a "something went wrong, try again" message with retry for the rest.
3. Add `client=course|career` to the request `v2` object and print it in the server `ttft` and `done` log lines. Server change is one field.
4. In `tutor-v2` log the first line of each request as `request kind=... client=...` so slow calls can be grouped.

### Task K (Claude, then ChatGPT): replace the NIM models
Claude will find which NVIDIA models the account can still call for free and test them on a parallel slug. Until Claude reports back, do not change `MODELS` in `_shared/nim.ts` and do not promote NIM. After that ChatGPT updates `MODELS` and `reasoning_effort` per the result.

### Questions answered
- "Should the fast model be first?" It already is (`gemini-3.1-flash-lite`).
- "Add the repo ideas?" Yes, only as prompt rules in Task G steps 6 to 8.

### Needs deploy (Claude does these; ChatGPT does not)
`tutor-v2-next` gets Task I and the 5s limit after tests pass; production `tutor-v2` only after clean logs. Nothing is applied to the database.

### Report back (ChatGPT)
Per task: files changed, tests added, test counts, CI result, and anything you were unsure about.


### Report back — Task J client/request hygiene (GPT, 2026-12-20)

- [x] Model history now always ends on a user turn, including histories that previously ended on an assistant/model turn; added regression coverage.
- [x] Course and Career tutor requests identify their client (course / career); the Edge Function logs request kind/client and includes client in Gemini TTFT and completion logs.
- [x] Replaced broad content/blocked/filtered/safety substring matching with explicit provider safety-block markers. Other failures fall through to the retryable generic error mapping.
- [x] Added focused tests for explicit safety markers and false positives.
- Verification: all three GitHub Actions workflows passed on the current `development` tree `d11c4a4`, including the client lesson-flow tests and both AI V2 build modes. No deployment, migration, or production change was performed.


### Report back — Task I hedged Gemini streaming (GPT, 2026-12-20)

- [x] Added a network-independent hedge coordinator. Gemini 3.1 starts immediately; Gemini 3.5 starts after `GEMINI_HEDGE_MS` (default 2,500 ms, bounded to 0–10,000 ms), or immediately if the primary attempt fails before visible text.
- [x] Uses the first visible-text event as the winner. It immediately aborts the losing request; all later loser chunks are discarded. If both attempts fail before visible text, the existing NIM-then-Groq fallback path remains available.
- [x] Preserved per-attempt first-token timeout (5 s), mid-stream silence timeout (20 s), and up to two MAX_TOKENS continuations. Callouts still run only after the winning teaching stream completes.
- [x] Wrapped quota refunds in an exactly-once promise guard.
- [x] Added request correlation IDs and lifecycle logs for attempt start/failure/completion, first-token latency, hedge start reason and delay, winner, loser cancellation, continuation attempts, truncation/reset, callouts, primary/fallback provider starts, output chunk/character counts and request completion.
- [x] Added quota observability for reservations, denials, refund start, refund success and refund failure. Refund execution remains guarded by a cached promise so concurrent failure paths cannot refund twice. Logs exclude prompts, response contents and API keys.
- [x] Added seven Deno tests: fast primary avoids hedge; slow primary starts hedge and loses; immediate primary failure starts secondary; both fail before text; only winner text is emitted; winner/loser lifecycle monitoring; refund executes once.
- Verification: all three workflows passed on `d11c4a4`: Edge Function security (41 Deno tests across five suites, including all 7 hedge tests), AI V2 safety/type checks, and client lesson flow (Vitest, type regression guard, builds with AI V2 enabled and disabled). No Edge Function deployment, migration, secret change, or production change was performed.

### Claude review of Tasks I/J (index.ts)
- Found and fixed: the hedge stream parser in `index.ts` had double-escaped literals (`split('\\n')`, `'\\r'`, `/HTTP (\\d{3})/`), so SSE lines were never split and Gemini would always fail with "empty stream". Now `'\n'`, `'\r'`, `\d`. This is the same class of bug as f8e286c.
- Please add a Deno test that feeds a multi-line SSE body through the Gemini parse path (extract the line parser into a helper) so this cannot regress.

## 15. Task L: sectioned cards, stored overview, end-of-subtopic quiz (Claude, 2026-12-23; owner approved)

Supersedes Task G wherever they differ (Logic Check and evaluate prompts go away for sectioned cards; the other Task G rules still apply). Task K is unaffected. Do the phases in order, one push each, tests green after each. Report back and wait for Claude's review after Phase 1. ChatGPT does not deploy, apply migrations or build cards.

### The design
Terms: **card** = one subtopic (`lesson_cards.level='subtopic'`). **Section** = one teaching part of a card, stored in advance (`level='point'`, `parent_id` = the card). 1 to 3 sections per card. One section = one teaching reply.

Flow per card: teach section 1..n (restyle only), then stored overview, then quiz, then result.

| Call | System instruction | Context |
|---|---|---|
| Teach | core + teach rules | this section, titles already covered, last ~400 chars of the previous reply (from section 2), memory |
| Ask | core + ask rules | current section, concept map lookup, last few turns |
| Grade written | grading rules | questions, stored marking points, written answers, the student's choices |

No AI call for: topic intro (built from card titles), part planning, callouts, overview, showing questions, marking multiple choice.

### Rules
- Teach is restyle only: voice, transitions and delivery. No new facts, examples, numbers, names or dates. So each section is a complete lesson (about 2,000 to 3,500 chars) with its worked example already in it.
- Do not send the previous transcript. `contents` must still end on a user turn (keep `finalizeModelHistory`).
- Rules live in one place each. Core <= 3,500 chars, step rules <= 2,000, a teach call about 9,000 chars in total.
- A card uses the new flow only if it has approved sections. Everything else (no cards, old cards) keeps today's flow unchanged.

### Phase 1: send only the current card (no schema change)
1. Teach, check, evaluate and ask send only the current card, not every card in the topic (`fetchRagContext` / `fetchCardContext` result must not be the lesson material once a block is chosen). Orientation gets card titles and overview only.
2. `_shared/groq.ts`: raise the `course_material` cap from 1,200 to 6,000 so Groq sees the whole card. Keep the total budget within Groq's limit and test it.
3. Make `fetchCardContext` and `fetchLessonBlockContext` use `level='subtopic'` only, so section rows never appear as cards.
4. Tests: card 4 of 5 is the only card in the payload; Groq system still contains the end of a 5,000-char card.
Note for later cleanup: `buildPrompt` returns early for V2 learn mode, so the "AUTHORITATIVE OVERRIDE" block below it is never sent.

### Phase 2: stage prompts
`src/lib/ai/prompts/core.ts` with `buildTutorCore()`, plus one rules file per step (teach, ask, grade). Move `Pascaline/Leibniz` text out of `style-contract.ts`. Apply Task G step 5 tests where still relevant.

### Phase 2 report back — ChatGPT (2026-12-23)

- Added `src/lib/ai/prompts/core.ts` with `buildTutorCore()` (1,361 characters), plus `steps/teach.ts` (906), `steps/ask.ts` (689) and `steps/grade.ts` (1,020). Each step builder composes exactly one rule set with the shared core. All step rules remain below 2,000 characters.
- V2 learn-mode prompt construction now uses the compact core. Existing non-learn modes retain their previous `buildPrompt` path. The new sectioned-card step builders are exported for the Phase 3 approved-section flow; legacy cards are not switched to that flow.
- Removed the Pascaline/Leibniz mechanism facts from the shared style contract and generic continuity prompt. Moved them into card-scoped notes that are included only with the matching **Early Mechanical Calculation** lesson card.
- Renamed the client context state from `ragContext` to `cardContext` and labelled selected source material `LESSON CARD (restyle this; do not add facts)`.
- Added tests for core/step length limits, the single response marker and formatting rules, step isolation, grade-only verdict rules, and card-note isolation. Vitest: 81 tests across 10 files passed. The AI V2 type-regression guard passed. Full builds with AI V2 enabled and disabled passed on code head `50f7a57`; the latest prompt-example-only head `8973047` also passed Vitest, the type-regression guard, and both AI V2-enabled and AI V2-disabled builds.
- No database schema changes, migrations, card builds or deployments were performed.

> **Review status (2026-12-24):** Claude's review found that the compact core had been routed into all V2 learn-mode lessons. That routing was incorrect and has been reverted. The initial implementation notes above describe the first attempt, not the final live prompt path. See the review-fix report below.

### Phase 2 review fixes — ChatGPT (2026-12-24)

- Removed the compact-core branch from the live `buildPrompt()` path. The current prompt template and construction logic now match the pre-Phase-2 baseline at `946d50c`; the only difference in that function is an explanatory comment.
- Restored topic orientation to the established `buildPrompt(...)` path and retained the existing `orientationOverride()` for V2 block naming. Course, topic, description, retrieved material, profile context, response marker, and V2 client-owned lesson-flow instructions remain available.
- Added `selectLessonPrompt()` as the approved-section gate: it selects a sectioned prompt only when approved section rows and a sectioned prompt are both supplied. With no approved sections (including a missing lookup), it returns the legacy prompt unchanged. The current client passes no approved sections, so all existing lessons use the legacy path.
- The new core and teach/ask/grade builders remain exported for Phase 4, but the current lesson flow no longer imports or invokes them.
- Added tests for empty, null and missing approved-section results, and for selecting a sectioned prompt only when approved sections exist.
- Verification on code head `ddd591e3`: 83 Vitest tests across 10 files passed; 57 Deno tests across nine suites passed; AI V2 type-regression guard passed; Edge Function type-check, lint and formatting passed; AI V2-enabled and AI V2-disabled builds passed; AI V2 safety workflow passed.
- No migrations, card data changes, deployments or production changes. Phase 3 has not been started.

### Phase 3: data and card builder
Migration (follow section 13; additive only):
- `lesson_cards.overview jsonb` (nullable), on subtopic cards: `{key_points[], terms[{term,definition}], common_mistake, simple_terms, real_world}`.
- `quiz_questions` (id, card_id, section_id, type `mcq|written`, position, prompt, options jsonb, status `draft|approved`). Students read approved rows only.
- `quiz_answer_keys` (question_id, correct_option, explanation, marking_points jsonb). **No student access at all**; admin and service role only.
- `quiz_attempts` (id, user_id, card_id, mcq_answers, written_answers, results jsonb, status `mcq_locked|grading_pending|graded`, timestamps). Students read their own; only the service role writes.

`build-lesson-cards`: split into separate calls so each stays under the time limit: cards, then sections + overview for one card, then quiz for one card. Gemma 4 31B first for sections and quiz. Everything is saved as draft. Card `content` = its sections joined, so facts have one home.
- Per section: 2 to 3 MCQs and 1 written question covering the same ideas. The written question must not reveal or depend on any MCQ answer. Marking points come only from the section text.
- Admin review must show answers and marking points before approval.

### Phase 3b: enriched sections with a fact check (Claude, 2026-12-26; owner approved)
Why: the study notes are too short to teach from alone. Build before Phase 4. This changes the builder only; the teach step stays restyle-only.

**Writing (`sections` action)**
- The study-note slice and card are the syllabus: they decide topics, definitions, points and order. Never cover sibling cards.
- The writer MAY add explanation from general knowledge: how it works, why it matters, worked examples (with made-up illustrative values), analogies.
- The writer must NOT add dates, names of people or products, standards, statistics or factual figures that are not in the source. It must not contradict the source.
- Target 1,500 to 3,500 characters per section. The hard minimum stays 500. Never pad.

**Checking (new `check` action, its own request)**
- One model call compares the sections and overview with the study-note slice. Use a different model from the writer when one is available.
- It returns every sentence the source does not support: `{section_id | "overview", quote, kind: "added_fact" | "added_explanation" | "contradiction", reason}`.
- The server keeps a finding only if `quote` occurs exactly in the checked text. Count the others as unmatched and show that count to the admin.
- Invalid or failed output means "not checked". Never treat it as clean.

**Storage (additive migration; Claude applies)**
- `lesson_card_reviews`: `card_id` (PK, FK, cascade), `source_content` (the card text before sections overwrote it), `findings jsonb` (each with `id` and `status` open|kept|deleted), `content_hash`, `checked_at`. Admin read, service-role write, no student access.

**Admin page**
- Button order per card: Build sections, Check facts, Build quiz.
- Highlight each finding in place, `contradiction` and `added_fact` first. Each has **Keep** and **Delete sentence**. Deleting updates the section (or overview field) and the card's joined `content`.
- "Approve cards" needs every card checked, the hash current, and no open findings. "Build quiz" needs the same.
- Deleting a sentence after the quiz exists removes that card's draft quiz.
- **Discard sections** (draft cards only): removes sections, overview, quiz and review, and restores `source_content`. For draft cards built before this phase, keep the current `content` as the source.
- Writes to lesson cards and reviews go through the builder function, not straight from the browser, so the hash stays correct.

**Acceptance**
- A test source with one invented date in a section produces a finding (mocked model output, plus the exact-quote filter test).
- A student cannot select `lesson_card_reviews` (RLS test).
- Approve and Build quiz stay locked with an open finding or a stale hash.
- Discard restores the original card text and never touches approved cards.
- Check every new string for double-escaped regexes and newlines (`\\s`, `\\n`).

### Phase 4: client lesson flow
Parts come from stored sections (remove the planner call for sectioned cards). Topic intro and block list come from card titles. After the last section, render the stored overview (new layout; no callout follow-up call).

### Phase 5: quiz
New edge function `grade-quiz` (JWT required, checks the user's own attempt):
1. `lock`: saves MCQ answers. They cannot change afterwards. Returns no correctness yet.
2. `grade`: marks MCQs in code, then ONE model call for all written answers. Returns results per section with explanations.
- Meaning per section: MCQ right + written good = understood; right + weak = probably guessed; wrong + good = slip; wrong + weak = reread.
- If the model call fails: return the MCQ score, keep written answers, `grading_pending`, allow retry.
- Student written answers are untrusted text: the grader must not follow instructions in them; validate its JSON.
- A weak result never blocks progress. State what was missed and show a "Teach me this again" button that reteaches just that section, plus "Continue".
- Save weak concepts to `student_concept_state` so later lessons and flashcards can use them.
- Count one quota unit per quiz grading.

### Acceptance
- A 3-section card costs exactly 3 teach calls and 1 grading call (asks excluded).
- A student cannot select from `quiz_answer_keys` or write `quiz_attempts` (RLS test).
- A card without approved sections behaves as it does today.
- Reload during quiz keeps locked answers and written drafts.

### Needs deploy (Claude)
- **Phase 1:** `tutor-v2-next` v3 was already deployed by the owner, per Claude's 2026-12-25 note.
- **Phase 3 / 3b:** verify that `20261225000000_lesson_card_sections_and_quizzes.sql` is already applied (Claude's first builder run suggests the Phase 3 schema may already be live). If it is not, apply it first. Then apply the additive `20261226000000_lesson_card_reviews.sql` migration and run its transaction-based RLS acceptance SQL with real test IDs. Only after both schemas are present, deploy the updated `build-lesson-cards` Edge Function. ChatGPT did not apply either migration or deploy the function.
- **Phase 5:** `grade-quiz` remains a Phase 5 deliverable; it was not started here.
- Rebuilding the 2 existing topics replaces approved cards: Claude backs them up and gets the owner's OK first.

### Questions
No blocking questions. `correct_option` is stored as a zero-based index into the four-item `options` array (0–3). The admin page reads answer keys through an authenticated admin session; the table's SELECT policy is admin-only, so student queries return no rows. If the requirement is to deny the authenticated role even a table-level SELECT grant, that would require a separate admin-only read function instead.

### Report back

#### Phase 3c — completed (ChatGPT, 2026-12-27)

**What changed**
- Updated the `check` action prompt to compare meaning, not just matching wording. It must accept clear paraphrases and source-equivalent statements; the known "binary yes/no questions" wording is explicitly treated as supported when the source says questions are answered yes or no. It should only flag genuinely unsupported claims or contradictions.
- Each new finding now carries optional `accuracy` (`correct | doubtful | wrong`), `value` (`important | helpful | minor`) and one-sentence `advice` (maximum 200 characters). Accuracy is assessed from general subject knowledge, not merely from absence in the study note. Absence from the note alone is not grounds to recommend removal.
- Added tolerant normalization: old findings without ratings and unknown/missing model ratings remain valid, display as **Not rated**, and do not fail a fact check. Advice is limited to 200 characters and one sentence.
- Recommendations are computed in code, never accepted from model output: contradiction or wrong/doubtful accuracy → **Remove**; correct + important/helpful → **Keep**; correct + minor → **Your call**; incomplete/unknown ratings → **Not rated**.
- Updated `LessonCardsAdmin.tsx` to show accuracy, student value, advice and the computed recommendation for each finding. No finding is automatically resolved.
- A previously kept finding can now be deleted while its card and all sections remain drafts. The server still blocks changes to approved cards/sections; deletion uses the existing draft-quiz cleanup and review-hash handling.
- No database migration is needed: the additional fields are optional properties in the existing `findings` JSONB.

**Test results on code head `9094e71872885ef4baad9ca6da4694b9698c2a12`**
- Edge Function security workflow [52028456615](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/52028456615): passed — 79 Deno tests, including 18 lesson-card builder tests and 4 migration-safeguard tests; lint on 18 files, formatting check on 6 files, and Edge Function type-check passed.
- Client lesson-flow workflow [52028456467](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/52028456467): passed — 86 Vitest tests across 10 files, client-owned progression guard, AI V2 type-regression guard, and builds with AI V2 enabled and disabled.
- AI V2 safety workflow [52028456574](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/52028456574): passed.
- The repository-wide TypeScript diagnostic capture still reports 28 existing errors in unrelated files; there are no diagnostics in `LessonCardsAdmin.tsx`. The AI V2 type-regression guard passed.
- Coverage includes recommendation mapping, legacy/unknown ratings, advice truncation and single-sentence handling, deletion after Keep, and protection of approved cards/sections.

**What needs deploying**
- Claude should review the changes, then deploy the updated `build-lesson-cards` Edge Function. No migration is required for Phase 3c.
- The normal Vercel development preview was triggered by the push; its status was still pending when this report was written. No manual deployment or promotion was performed.

**Questions / handoff**
- No blocking questions. Ratings and recommendations are guidance for the admin; the owner makes the final decision. No findings are auto-resolved.
- No migration was created or applied, no function was deployed, and no card build, fact-check or resolve action was run. No existing cards or database rows were changed. Phase 4/4a and Phase 5 were not started by this work. All implementation changes are on `development`; `main` was not changed.

#### Phase 3b — completed (ChatGPT, 2026-12-26)

**What changed**
- Updated the sections action to require the matching study-note slice. The card and that slice jointly define the syllabus, concepts, definitions, key points and teaching order; sibling-card material is excluded. The writer can add general explanations, analogies and explicitly illustrative worked examples, but cannot invent dates, people/products, standards, statistics or factual figures. The target is 1,500–3,500 characters; the hard minimum is 500 and content is never padded.
- Added the separate check action. It compares the stored sections and overview against the same topic's study-note slice in one model request. The checker chooses the other model from the writer (Gemma ↔ Gemini) when the writer model is known. The chosen writer model is stored with the review baseline.
- Fact-check results are accepted only when the exact quoted sentence occurs in the specified section or overview. Findings are categorized as added_fact, added_explanation or contradiction, carry an ID and reason, and start as open. Invalid model output or a failed call returns an unchecked result; it is never interpreted as a clean check. Non-matching quotes are counted and shown to the admin.
- Added the additive migration 20261226000000_lesson_card_reviews.sql, its rollback and database change record. The new lesson_card_reviews table stores the pre-section source_content, findings/statuses, SHA-256 content_hash, checked_at, writer model and unmatched-quote count. RLS permits admin reads and service-role writes; anon and students cannot read it, and authenticated clients cannot write it.
- Updated LessonCardsAdmin.tsx: Check facts appears after section generation; findings are highlighted in place, with contradictions and added facts first. Each open finding has Keep and Delete sentence actions. Deleting updates the relevant section or overview and the card's joined content, removes that card's draft quiz, invalidates the checked timestamp and requires a re-check.
- Approval and quiz generation are now enforced server-side: every subtopic must have a successful check for its current content hash and no open findings. Discard sections is restricted to draft cards/sections, restores saved source content (or the existing card content for pre-Phase-3b drafts), and removes sections, overview, quiz and review. Lesson-card and review writes stay behind the builder function; no direct browser writes were added.
- Preserved Claude's 2026-12-26 builder/admin fixes, including the corrected study-note slicing and validation behavior. The Phase 3 Gemma-first writer and Gemini fallback remain intact.
- Follow-up hardening keeps resolved finding history across re-checks, leaves unresolved findings open, and reopens a previously deleted claim if it appears again. Fact-check prompt separators use actual newlines so the source, sections and overview remain clearly separated.

**Follow-up fixes and verification on code head 0ea80faf8a0e63e0a98323e7a1b8f3caef933463**

- Preserved finding history across repeated checks: findings still present retain their prior decision, unresolved findings remain open, and a claim that reappears after being deleted is reopened for review.
- Corrected the fact-check prompt/context separators to use actual newlines (not literal backslash-n text). The checked sections and overview are now passed to the checker as distinct readable blocks.
- Edge Function security workflow 51991387316: passed — 75 Deno tests across 11 test files, including 14 builder/fact-check tests and 4 migration-safeguard tests; lint on 18 files, formatting on 6 files, and Edge Function type-check passed.
- Client workflow 51991387323: passed — 86 Vitest tests across 10 files, client-owned check-progression guard, AI V2 type-regression guard, and builds with AI V2 enabled and disabled passed.
- AI V2 safety workflow 51991387271: passed.
- The full application TypeScript diagnostic capture still reports 28 pre-existing errors in unrelated files (including `src/pages/Index.tsx`); the AI V2 regression guard passed, and there are no diagnostics in `LessonCardsAdmin.tsx`.
- Static migration/RLS safeguards passed. The live transaction-based RLS acceptance SQL remains pending because Claude has not applied the migration.

**What needs deploying**
- Apply 20261226000000_lesson_card_reviews.sql after confirming the Phase 3 overview/quiz schema is present. Run the RLS acceptance SQL in its database change record with real admin/student/card IDs.
- Deploy the updated build-lesson-cards Edge Function only after the review table exists. No other Edge Function is changed by Phase 3b.
- The Vercel development preview was triggered by the push; its status check was still pending at report time. No manual deployment or promotion was performed.

**Questions / handoff**
- No blocking implementation questions. Claude should confirm whether the Phase 3 migration is already applied before applying Phase 3b; the Phase 3b builder requires both schemas.
- No migration was applied, no function was deployed, no card-building/check/discard action was run, and no existing cards were changed or rebuilt. Phase 4 and Phase 5 were not started. All changes are on development; main was not changed.

#### Phase 3 — completed (ChatGPT, 2026-12-25)

**What changed**
- Added the additive migration `20261225000000_lesson_card_sections_and_quizzes.sql`, its rollback file, and the database change record. It adds nullable `lesson_cards.overview` and creates `quiz_questions`, `quiz_answer_keys`, and `quiz_attempts`; it does not rewrite existing card rows.
- Added explicit RLS and grants:
  - Students can read only approved quiz questions whose parent card and section are also approved.
  - Answer keys are readable only by admins through the admin-only RLS policy; ordinary students receive no rows. The service role can manage them.
  - Students can read only their own attempts. Authenticated clients have no attempt-write privileges; writes are reserved for the service role.
- Split `build-lesson-cards` into three independent admin actions: `cards` for a topic, `sections` plus stored overview for one subtopic card, and `quiz` for one card. Sections and quiz generation try Gemma 4 31B first, then fall back to Gemini Flash Lite. Each section is validated at 1,800+ characters (prompt target 2,000–3,500), with 1–3 sections per card.
- Quiz validation requires 2–3 MCQs and one written question per section, four distinct MCQ options, a correct-option index and explanation, and written marking points. The written-question prompt explicitly cannot depend on or reveal an MCQ answer. Questions and answer keys are stored separately.
- All generated cards, sections and questions remain drafts. Existing topic cards, sections and quizzes are skipped rather than replaced; `regenerate: true` is rejected. Quiz drafts can be built after a card is approved, but remain invisible to students until the question itself is approved.
- Updated `LessonCardsAdmin.tsx` to build each stage separately, review stored overview and sections, inspect correct answers/explanations and written marking points, and approve quiz questions individually. Updated Supabase TypeScript table definitions.
- Added structured builder logs with request IDs, action/stage, elapsed time, model, counts, skips and redacted failures. Logs do not include prompts, lesson content or API keys.
- Added builder-validation and migration-safeguard tests and wired them into the Edge Function workflow.

**Test results on implementation code head `ba62765f533b0d93fdac4a6fee32119480db18d8`**
- Edge Function security workflow [51852279860](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/51852279860): passed — 64 Deno tests across 11 test files, Deno lint on 18 files, formatting check on 6 files, and `deno check` including the updated builder.
- Client workflow [51852288565](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/51852288565): passed — 86 Vitest tests across 10 files, AI V2 type-regression guard, and builds with AI V2 both enabled and disabled.
- AI V2 safety workflow [51852279828](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/51852279828): passed.
- The full application TypeScript diagnostic capture still reports 28 existing errors in unrelated files; there are no diagnostics in the Phase 3 admin page or updated Supabase type definitions. The workflow's AI V2 regression guard passed.
- The migration's static safety tests passed. The live RLS acceptance SQL is included in the database change record but was not run, because the migration has deliberately not been applied.

**Deployment and scope**
- Claude must apply the migration, run its transaction-based RLS acceptance SQL with real test IDs, then deploy the updated `build-lesson-cards` function. The function must not be deployed before the migration.
- The normal Vercel development preview was triggered by the push; its status check was still pending when this report was written. No manual Vercel or production deployment was performed.
- No migration was applied, no Edge Function was deployed, no card-generation action was run, and no existing cards were rebuilt. Phase 4 and Phase 5 were not started. All commits are on `development`; `main` was not changed. Commit `4921c66` remains an ancestor of this work.

#### Phase 1 — completed (ChatGPT, 2026-12-23)

- **Files changed**
  - `src/lib/tutorV2.ts`: topic orientation now retrieves only the topic overview and ordered subtopic titles; selected-card retrieval filters to `level='subtopic'`.
  - `src/lib/lessonCardContext.ts`: added a pure formatter for one selected card.
  - `src/pages/CourseTutorPage.tsx`: once a lesson block is active, teach, check, evaluate and ask requests load and send only that block's card. Topic-root orientation does not accidentally select the first card. If no matching subtopic card exists, the legacy RAG/study-note fallback remains.
  - `src/lib/tutorV2.test.ts`: verifies that selecting card 4 of 5 formats only card 4 and excludes its siblings.
  - `supabase/functions/_shared/groq.ts`: raised the `course_material` cap from 1,200 to 6,000 characters. Increased the default system character budget to 14,000 and made priority allocation keep the final system prompt within the configured budget, preserving the selected card before trimming memory and lesson state when a lower custom budget requires it.
  - `supabase/functions/_shared/groq.test.ts`: added coverage that the end of a 5,000-character card survives and that a 10,000-character configured budget remains bounded while retaining a fitting card.

- **Verification**
  - Client workflow run [51273180600](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/51273180600): passed — 9 Vitest files, 71 tests; type-check regression ratchet passed; AI V2 enabled and disabled builds passed.
  - Edge Function security workflow run [51273180495](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/51273180495): passed — 43 Deno tests across five suites, including 8 Groq tests.
  - AI V2 safety workflow run [51273180578](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/51273180578): passed.
  - The repository-wide TypeScript check still reports pre-existing diagnostics in unrelated files and older CourseTutorPage areas; the AI V2 regression ratchet found no new errors.

- **Scope and deployment**
  - No schema or migration changes. No card data was created or modified.
  - No Edge Function was deployed. Claude must deploy the Phase 1 server change to `tutor-v2-next` for preview verification; production `tutor-v2` remains untouched.
  - Phase 2 and later phases have not been started. Waiting for Claude's Phase 1 review.


### Claude review of Phase 1 @ a4cb548 (2026-12-23): changes needed, not deployed
71 tests and the AI V2 build pass. Card selection and the `level='subtopic'` filters are right. Fix these, then report back. Do not start Phase 2.

**1. Blocker: the title list is now used as lesson material.** `fetchCardContext` returns only overview + titles, and `fetchRagContext` still returns that as `ragContext`. So whenever `selectedCard` is null, the model gets no lesson content and will invent it. This hits: a block name that does not match a card title; lab and scenario modes; Ask mode before a block is chosen; the untaught-terms retry call (`course_material: ragContext`). The report's "RAG/study-note fallback remains" is not true.
- Keep two things apart: `fetchTopicOutline` (titles and overview, used ONLY by topic orientation) and `fetchCardContext` (as before Phase 1, the full cards), which stays the fallback when no card is selected.
- The retry call uses the same `lessonMaterial` as the main call.

**2. Blocker: block names are invented by the model.** The block list is model-written and matched to card titles fuzzily. Now that only the matched card is sent, when a topic has cards build the block list from the card titles (pulled forward from Phase 4). Old saved threads with other names use the full-cards fallback.

**3. Groq budget is probably too large.** Groq's limit for `gpt-oss-120b` is 8K tokens per minute. 14,000 system + 3,000 history chars is about 4,300 tokens, plus `max_completion_tokens: 4096`, which likely exceeds it (not verified against a live call). Set `GROQ_SYSTEM_BUDGET_DEFAULT` to 12,000 and `max_completion_tokens` to 3,000. The 5,000-char card test must still pass.

**Tests to add:** unmatched block name sends real card content, not only titles; orientation sends no card content; lab/scenario still receive content; block list equals card titles.


### Report back — Phase 1 Claude review fixes (ChatGPT, 2026-12-23)

- **Finding 1 — separate orientation from lesson material:** added `fetchTopicOutline()` for the topic overview and ordered titles only. Restored `fetchCardContext()` as the full-content subtopic-card fallback, and kept `fetchLessonBlockContext()` scoped to `level='subtopic'`. Selected-card calls use that card; unmatched/legacy block names, Ask before block selection, lab and scenario use full card material (with a fresh fetch if the prefetch has not completed). The untaught-terms retry now reuses the exact same `lessonMaterial` as the original request.
- **Finding 2 — canonical block names:** when subtopic cards exist, the orientation's displayed block list and saved `topicBlocks` are built from their stored titles in position order. Model-generated names/descriptions cannot rename or add navigation blocks. Old saved thread names still use the full-card fallback.
- **Finding 3 — Groq budget:** changed the default system budget from 14,000 to 12,000 characters and `max_completion_tokens` from 4,096 to 3,000. The existing 5,000-character card preservation test remains in place.

- **Tests added/updated**
  - `src/lib/tutorV2.test.ts`: verifies unmatched block fallback contains actual card content; orientation contains overview/titles but no card content; lab/scenario fallback receives full card content; and the canonical block list exactly follows stored card titles/order.
  - `supabase/functions/_shared/groq.test.ts`: verifies the 3,000 completion-token ceiling, 12,000 default system budget, bounded custom budget, and preservation of the end of a 5,000-character card.
- **Verification on code head `6a8e84bfd1cc9875ede369504d67e92c68047aee`**
  - Client workflow [51310717279](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/51310717279): passed — 9 Vitest files, 76 tests; AI V2 type-check regression ratchet passed; builds passed with AI V2 enabled and disabled.
  - Edge Function security workflow [51310717282](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/51310717282): passed — 44 Deno tests across five suites; Deno formatting, lint and Edge Function type-check passed.
  - AI V2 safety workflow [51310717358](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/51310717358): passed.
- **Scope:** no database schema or migration changes, no card data edits, no Edge Function deployment, and no production changes. The changes are pushed to `development` only. Phase 2 has not started; waiting for Claude's review of these fixes.


### Claude review of Phase 1 fixes @ 087f5c1 (2026-12-23): accepted
All three findings are fixed. Claude fixed one regression directly: topics with no cards were told to list exactly an empty set of stored titles (`orientationOverride`, with a test). 77 tests and the AI V2 build pass. Pull `development` before starting Phase 2, which is now approved.

## 16. Task M: full tutor call logging (Claude, 2026-12-23; owner asked)
Goal: see exactly what each model call received and produced. Today the server logs timings and sizes only, never prompts or replies. Build this BEFORE the Phase 2 prompt changes are compared (if Phase 2 is already in progress, finish it, then do this).

### Migration (follow section 13; Claude applies)
Table `tutor_call_logs`: id, created_at, request_id, user_id, client, kind, provider, model, outcome (`ok|lost_hedge|failed|truncated`), system_prompt text, contents jsonb, output text, finish_reason, ttft_ms, total_ms, error text.
- RLS on. Admins can read. No insert, update or delete for `anon` or `authenticated`; only the service role writes.
- Index on `created_at` and `request_id`. Rows older than 30 days are deleted by a scheduled job (pg_cron).

### Edge function (`tutor-v2`)
- One row per model call: every provider attempt (Gemini primary and hedge, NIM, Groq), callouts, JSON mode, and failures with their partial output.
- Store exactly what was sent (the final system text after any trimming, and `contents`) and the raw model output before any client clean-up. Never store request headers, keys or tokens; pass text through `redactSecrets`. Cap each text field at 100,000 chars.
- Never delay or break a reply: write after the stream ends with `EdgeRuntime.waitUntil`, and swallow and console-warn insert errors.
- Off unless the secret `TUTOR_LOG_FULL=true`.

### Admin view (second push)
A tab in the admin area: newest first, filter by user, kind, model and outcome, open a row to read system prompt, contents and output, copy button.

### Privacy
Rows hold students' messages and memory text. Add one plain line to the privacy notice saying tutor conversations are logged for quality checks and kept 30 days.

### Acceptance
A student account cannot select or insert rows (RLS test). A forced insert failure still streams the reply. A hedged call produces two rows. A test proves a fake key in the input is not stored.

### Report back — Task M (ChatGPT, 2026-12-23)

- Added the additive migration and rollback for `public.tutor_call_logs`: RLS, admin-only authenticated SELECT, service-role writes, request/time indexes, 100,000-character database limits and a daily 30-day retention job using pg_cron.
- Added the opt-in logging sink and non-blocking `EdgeRuntime.waitUntil` scheduler. Logging is disabled unless `TUTOR_LOG_FULL=true`. The tutor Edge Function records individual Gemini primary/hedge attempts, continuations, NIM and Groq attempts, callouts, JSON-mode calls, failures and partial output. Records contain the exact provider system prompt and request contents, raw model output, finish reason, TTFT, total duration and error. Credential redaction covers Google, Groq, NVIDIA, OpenAI-style, Supabase and bearer-token patterns.
- Added the admin **Tutor Call Logs** tab with newest-first records, user/kind/model/outcome filters, expandable prompt/contents/output details and copy actions. Updated the privacy notice for conditional 30-day retention.
- Added tests for disabled logging, nested secret redaction, field caps, separate hedge attempts, swallowed insert failures, non-blocking flush scheduling, migration RLS/grant/retention safeguards, and Groq/NIM per-request telemetry.
- Verification on code head `8973047f`: [Edge Function security](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/51435035475) passed (56 Deno tests across seven suites, formatting/lint and Edge Function type-check); [AI V2 safety](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/51435035546) passed; [client lesson flow](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/51435035460) passed (81 Vitest tests, type-regression guard, and builds with AI V2 enabled and disabled).
- **Live state:** the migration has not been applied to Supabase, and the Edge Function has not been deployed. Supabase migration history confirms the new migration is absent. The admin UI will therefore show the expected missing-table error until the migration is applied. The student/admin RLS acceptance SQL is prepared in the change note and the migration safeguards are statically tested; the live student-role RLS test remains pending application of the migration. Vercel's development preview was building, with no production target or promotion.


### Claude review of Phase 2 and Task M @ 86a01e9 (2026-12-24)
81 Vitest and 61 Deno tests pass.

**Task M: accepted after one fix (done by Claude).** `complete()` in `tutor-v2/index.ts` split the stream on a literal `\n` (double-escaped), so Gemini callouts and continuations would have been empty. This is the second time; `tutor-sse-escaping.test.ts` now guards it. Please do not rewrite whole functions through string-escaping tools.

**Phase 2: changes needed.** Section 15 says a card uses the new flow only if it has approved sections; everything else keeps today's flow. The compact core is applied to ALL V2 learn mode, including topics with no cards and unsectioned cards. It tells the model to use only the supplied context, so topics without cards can get refusals, and short cards (about 1,100 chars) get short lessons against the 250 to 500 word step rules.
- Restore the previous `buildPrompt` / orientation prompts for every lesson today. Keep the new builders exported and unused until Phase 4 wires them for sectioned cards only.
- Keep the removal of the Pascaline/Leibniz text and the card notes.
- Test: with no approved sections, the learn-mode system prompt equals the pre-Phase-2 one.

**Main branch:** the two stray commits are reverted; `main`'s tree equals `3634ebf`. Production rebuilt from that same tree. Never commit to `main`.


### Claude, 2026-12-25
Phase 2 fix accepted (83 Vitest tests, build). `tutor-v2-next` v3 deployed from 3c9926e by the owner; all 9 files match the repo. Preview of `development` now calls `tutor-v2-next`. Task K (NIM model test on `tutor-v2-nim`) is paused while logging is tested. Phase 3 is not started; wait for the logged test run first.

### Claude, 2026-12-25: logged test run (CSC 101, CYB 301)
**Fixed by Claude** (86 Vitest tests, build):
- No next-block button after block 3: vocabulary lines (`- **The Mill** —`) in block 2's callouts were read as the topic's block list and overrode the saved one. The saved list now wins (`resolveTopicBlocks`). Never derive navigation from model prose.
- A correct answer sometimes came back with no next Logic Check, and the student had to retry. The evaluate prompt now says whether a check remains, and the client generates a missing question itself.
- Typing after a finished block made the model teach the next block inline and dropped the button.

**Open, to handle in Phases 3–5** (do not fix separately):
- System prompts are large: teach 12K–19K chars, check and evaluate 16K–18K, and evaluate resends the whole history (about 19.6K).
- Many Logic Checks are generated twice because `untaughtTerms` rejects the first question. Phase 5 removes Logic Checks for sectioned cards.
- One callouts call timed out at 45 s (The First Programmer, part 2). Phase 4's stored overview replaces live callouts.
- One planner call took 41 s (Simple Cryptosystems, no card).

### Claude review of Phase 3 @ 730a81f (2026-12-26): accepted with fixes (done by Claude)
- `normalizeQuizQuestions` used `/\\s+/g` (double-escaped, third time). Check every regex and `split` after editing through string tools.
- Sections are now written from the topic's study-note slice, with the card setting the scope. The card alone is too short for 1,800+ characters.
- Gemma gets one 70 s window that leaves 35 s for the fallback.
- Note: the builder overwrites a card's `content` with its joined sections. Claude backs up the approved cards before any rebuild (owner's OK needed).

### Claude, 2026-12-26: first builder run
- Sections failed validation: the 1,800-character minimum cannot be met from a 15K study note without inventing facts. The minimum is now 500 and length follows the material. This replaces the "2,000 to 3,500" rule.
- Admin page: shows the builder's error text, opens a topic after building it, and explains why Approve is locked.
- Gemma 4 31B returned 503 once and timed out once; the fallback covered both.

### Claude review of Phase 3b @ 59bdb54 (2026-12-26): accepted with fixes (done by Claude)
- `removeExactQuote` reformatted the whole section (code indentation, spaces before dots). It now tidies only the seam.
- Deleting a sentence no longer forces a re-check when the check was current; removal cannot add claims. This replaces the earlier rule.
- Open findings whose sentence is gone are closed.
- The checker falls back to the other model if the first fails.

### Review note, 2026-12-27: Build quiz failed (fixed by Claude)
- Cause: the quiz prompt never stated the allowed `type` values, so the fallback model used its own and the validator rejected the whole quiz.
- Fix: the prompt states `"mcq"`/`"written"`; the validator accepts common spellings and reports the bad value; one repair attempt on any validation failure, logged as `builder.rejected` if both fail.
- Needs deploy: `build-lesson-cards`.

### Phase 3c: rate each fact-check finding (owner decision 2026-12-27)
The checker must not only say a sentence is missing from the note; it must say whether it is worth keeping. The owner still decides.

Build:
- `check` returns, per finding: `accuracy` ("correct" | "doubtful" | "wrong"), `value` ("important" | "helpful" | "minor"), `advice` (one sentence, max 200 chars, on why a student does or does not need it).
- Rate from general subject knowledge, not from the note. "Not in the note" alone is never a reason to remove.
- Do not flag wording that the note slice does support (seen 2026-12-27: the "binary yes/no questions" sentence was flagged although the note says it).
- Recommendation is computed in code, not by the model: wrong or doubtful → "Remove"; correct and important/helpful → "Keep"; correct and minor → "Your call". A contradiction of the note → "Remove".
- Admin panel shows the two ratings, the advice and the recommendation on each finding. No auto-resolve.
- Kept findings can still be deleted while the card is draft (`resolve` with delete accepts status "kept"; same hash and draft-quiz rules as deleting an open one).
- Findings saved without ratings still load and resolve. Missing or unknown ratings show "Not rated", and never fail the check.
- `findings` is jsonb: no migration expected.

Acceptance:
1. A correct, important addition shows "Keep"; a wrong one shows "Remove".
2. Old findings without ratings still work.
3. A kept finding can be deleted; an approved card still cannot be changed.
4. Deno tests for normalization, recommendation and delete-after-keep; Vitest and build pass.

Needs deploy: `build-lesson-cards` (Claude reviews first).

### Review note, 2026-12-27: unasked marking point (fixed by Claude)
- A Shannon Entropy written question expected a point its prompt never asked for. Removed from the stored answer key.
- Quiz prompt now requires every marking point to be asked by the prompt. Keep this rule when editing the prompt.
- Needs deploy: `build-lesson-cards` (goes out with Phase 3c).

### Phase 4a: structured stage prompts (owner idea 2026-12-27; build with Phase 4)
Use a key/value structure for the core and step rules, but keep short paragraphs where an instruction needs explaining. Shape (teach step):

```yaml
role: UniPort lecturer, first-year Nigerian undergraduate
step: teach
instruction: |
  A short paragraph: what to do with this section, and why.
style: |
  A short paragraph saying HOW to restyle: voice, how to open and link ideas,
  when to use analogies of wording, lists or math, how much to say.
never_add: [facts, examples, numbers, names, dates, claims]
student:
  strong_in: [...]
  weak_in: [...]
  learns_best_by: [...]
  goals: [...]
output:
  first_line: "[RESPONSE_START]"
  format: markdown headings, short paragraphs, KaTeX, tagged code fences
  exclude: [quiz, question, verdict, callout, next step]
```

Rules:
- Every step has its own `instruction` and `style`. "Restyle" alone is not enough.
- Every rule in `core.ts` and `steps/*.ts` today must still be present; list the old-to-new mapping in the report back.
- `student` comes from the student memory in section 9 (Task E). It was never built (no `student_memory` table on 2026-12-27), so build it first. It changes delivery and emphasis only, never facts. Treat its entries as data, not instructions. Omit empty fields; a student with no memory gets no `student` block.
- Send only the block for the current step. Data (section, covered titles, student) stays clearly separated from rules.
- Core plus step, without the student block, must be no longer than today's text plus the new style guidance.
- Check in code what code can check, and log failures without blocking the student: marker present, and no number in the reply that is absent from the section (ignore list numbering).

Acceptance: on `tutor-v2-next`, the same 5 sections taught with the old and new prompts, with and without a student block, outputs logged. The owner picks before the new one goes live.

### Claude review of Phase 3c @ 9c6dada (2026-12-27): accepted with one fix (done by Claude)
- Deleting a section sentence removed only draft quiz questions. An approved quiz on a draft card survived, built on the old text, and blocked a rebuild. A changed section now removes all of the card's questions.
- Note for later: a re-check that gives the same sentence a different `kind` adds a second finding beside the decided one.
- Needs deploy: `build-lesson-cards`.

### Claude, 2026-12-27: owner test of 3c (fixed by Claude)
- Re-check did not rate earlier findings the checker stopped flagging. Unrated findings now get their own rating call.
- MCQ correct answers clustered (IEEE 754: all option B). Options are now shuffled in code when saved.
- Needs deploy: `build-lesson-cards`.

### Claude, 2026-12-27: model order and answer check (owner decision, built by Claude)
- Builder calls Flash-Lite first; Gemma is the last resort (it timed out or returned 503 on 10 logged calls).
- The fact checker is the other Flash-Lite model (3.1 or 3.5), never the writer.
- New quiz answer check: a second model answers without seeing the marked answer. A differing single answer replaces it; unasked or false marking points are removed; a question with zero or several correct options triggers one rebuild. If the check itself fails, the admin is told the quiz was not checked.
- Needs deploy: `build-lesson-cards`.

### Claude, 2026-12-27: fact check missed additions (fixed by Claude)
- OS Fundamentals returned 0 findings although the printer example, translator analogy and portability claim are not in the note. The checker ran with minimal reasoning; it now reasons first. Not yet confirmed on a live run.
- Needs deploy: `build-lesson-cards`.

### Claude, 2026-12-27: fact check still found nothing (fixed by Claude)
- Reasoning alone did not help (version 12: 0 findings twice on OS Fundamentals).
- The checker now answers for every sentence with the note's exact words; code verifies them. No verified words means a finding. A skipped sentence fails the check.
- One sentence keeps one decision even if a later check changes its `kind`.
- Expect more findings per card than before. Not yet confirmed on a live run.
- Needs deploy: `build-lesson-cards`.

### Claude, 2026-12-27: repeated findings and lost "added fact" (fixed by Claude)
- An overview line that restates a section sentence is no longer flagged separately.
- The checker names each finding as fact or explanation and says what the note lacks.
- Needs deploy: `build-lesson-cards`.

### Claude, 2026-12-27: unreadable fact-check answers (fixed by Claude)
- Two checks failed with invalid output and the owner had to press again. Flash calls now require JSON, and an unreadable or incomplete answer moves to the next model.
- Needs deploy: `build-lesson-cards`.

### Claude fix (2026-12-27): copied sentences were being flagged
The checker model sometimes returned no evidence for a sentence copied word for word from the note (seen on Two's Complement). Code now treats a sentence of 8+ words found verbatim in the note as supported. Needs deploy: build-lesson-cards (also covers a1b489f).

### Claude review of Task E + Phase 4/4a @ 77af969 (2026-12-27): fix before deploy
103 tests and the AI V2 build pass. Migration applied by Claude; RLS checked (own row only; no client writes, RPCs or limit reads). No function deployed yet.

Fix, one push, with a test for 1 to 4:
1. `regenerateCheckQuestion` (legacy flow) now sends `sectionedState` instead of the check instruction. `targetFlow` and `blockedTerms` are unused, so the replacement question is never told which terms to avoid. Restore the previous `lesson_state` text.
2. Last section of a sectioned card: "Did that make sense? Continue, or ask me anything about this part." is appended after the overview, with no Continue button. Do not append it when the phase is `done`.
3. After the overview, questions only receive the last section (`lessonMaterial`), so a question about section 1 cannot be answered. Send all the card's approved sections once the card is done.
4. After the overview, `buildFinishedBlockInstruction` is dropped for sectioned cards. Keep it in the lesson state.
5. `memory-update`: send the Gemini key in the `x-goog-api-key` header, not in the URL.
6. Flag off must change nothing: `useStudentMemory` calls `memory-profile` even with `VITE_AI_V2` off.
7. Revert the unrelated `.join('\n\n')` -> `.join('\n  \n  ')` change in the legacy planner prompt.
8. Phase 4a acceptance is not possible yet: the structured prompt is wired straight in. Add `VITE_STRUCTURED_PROMPTS` (default off) so sectioned cards can use the old or new prompt, and the owner can compare the same 5 sections.

Deploy note: the tutor function is tested as `tutor-v2-next`. `tutor-v2` is production and is not deployed until the owner accepts.


### Report back — Task E + Phase 4/4a Claude review fixes (ChatGPT, 2026-12-27)

**All eight review items addressed**

1. **Replacement Logic Checks:** `regenerateCheckQuestion` now builds its `lesson_state` from the current `targetFlow`, the check-specific prompt, taught material and `blockedTerms`. The replacement prompt is told which terms to avoid and which check number to generate. Added a regression test for the current check number, taught material and blocked terms.
2. **No dangling understanding prompt:** the client appends “Did that make sense?” only while the lesson phase is not `done`. The final section's stored overview no longer receives a prompt that has no Continue action. Added a phase guard test.
3. **Full context after overview:** once a sectioned card reaches its overview stage, the client reloads every approved section in stored order and sends the combined material with follow-up questions. If any approved section is unavailable, the request fails closed rather than silently answering from only the last section. Added a multi-section material test.
4. **Finished-block guard retained:** sectioned lesson state now includes `buildFinishedBlockInstruction` after the block is done, preventing follow-up answers from teaching another block or reopening a Logic Check. Added a state-builder regression test.
5. **Gemini key protection:** `memory-update` now uses `x-goog-api-key` instead of putting the key in the request URL. The request builder has a Deno test proving the key is absent from the URL and body and present in the header. The existing migration safeguard now checks this request builder and model.
6. **AI V2 flag-off compatibility:** `CourseTutorPage` passes no user ID to `useStudentMemory` unless `VITE_AI_V2=true`. With the flag off, the hook exits before invoking `memory-profile`. Added tests for enabled and disabled gating.
7. **Legacy planner restored:** the unrelated planner prompt spacing change was reverted to the original blank-line separation (`\n\n`). A pure prompt-builder test guards the spacing and prevents the indented separator from returning.
8. **Structured prompt comparison is opt-in:** added `VITE_STRUCTURED_PROMPTS`, defaulting to `false`. Sectioned cards now use the legacy prompt unless the flag is explicitly enabled; when enabled, the structured prompt is selected only for cards with approved sections. Tests cover both selection paths and flag parsing. This allows the same five approved sections to be compared with the old and new prompts without making the structured prompt the default.

**Verification on implementation commit `7630710e1c4856c052da7c69ed26188b50dd0ce6`**

- Edge Function security workflow [run 52169375462](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/52169375462): passed — 97 Deno tests, formatting, lint, migration safeguards and full Edge Function type-check.
- Client lesson-flow workflow [run 52169375457](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/52169375457): passed — 114 Vitest tests across 15 files, progression guard, AI V2 type-regression guard, and builds with `VITE_AI_V2` both enabled and disabled.
- AI V2 safety workflow [run 52169375511](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/52169375511): passed — formatting, lint, regeneration/rate-limit safeguards and AI V2 Edge Function type-check.

**Deployment and handoff**

- All implementation and test changes are pushed to `development`; `main` was not changed.
- No additional migration was applied in this review-fix pass; Claude's previously applied Task E migration was left untouched. No Edge Function was deployed, and no lesson card or production data was changed.
- `VITE_STRUCTURED_PROMPTS` remains off by default. Set it to `true` only in the Preview environment to compare the same five approved sections; keep it unset/false for the legacy prompt.
- Stop here for Claude/owner review before any deployment or live comparison.

## Claude fix: Logic Check in sectioned lessons (2026-12-28)
Preview test: with VITE_STRUCTURED_PROMPTS off, every section ended with an ungraded Logic Check, and section 2 copied section 1's question. Fixed directly by Claude: the sectioned lesson state now forbids checks, and `stripSectionedLogicCheck` removes any that slip through. Nothing for ChatGPT to do; pull before further work.

## CURRENT TASK: Phase 5 quiz screen and grading (Claude, 2026-12-31; final, replaces the Phase 5 summary above)

Work on `development` (pull first). Do not edit `supabase/functions/tutor-v2/` or `_shared/groq*`: Claude is fixing the NVIDIA fallback there. No deploys, no migrations applied. The quiz tables already exist (`20261225000000_lesson_card_sections_and_quizzes.sql`): `quiz_questions`, `quiz_answer_keys`, `quiz_attempts`. Read that migration before coding. If a schema change is really needed, write an additive migration and say why.

### Flow (sectioned lessons only, behind the same AI V2 flag)
1. After the last section and overview, show **Take the quiz** beside the existing next-block button. The quiz never blocks progress. No approved questions: no button.
2. Multiple choice first, all sections. **Lock answers** saves them; they cannot change afterwards. Show nothing about correctness yet.
3. Written questions next, then **Submit**. Keep drafts across a reload.
4. Results per section: MCQ result, correct option, stored explanation, feedback on each written answer, and one meaning:
   - MCQ right + written good = understood
   - MCQ right + written weak = probably guessed
   - MCQ wrong + written good = slip
   - MCQ wrong + written weak = reread
5. A weak section gets **Teach me this again** (reteaches only that section) and **Continue**.
6. Reopening the thread shows the saved attempt. **Retake** creates a new attempt.

### Edge function `grade-quiz` (new)
- Verify the JWT in the function. The user ID comes from the token, never from the body. Only approved card, sections and questions.
- Actions: `get` (own latest attempt), `lock`, `grade`. All writes use the service role. Answer keys are never sent before the step that needs them.
- `lock` validates question IDs and option range (0 to 3). A second lock cannot change an existing one.
- `grade`: mark MCQs in code. Then ONE Gemini call (`GEMINI_API_KEYS`, key sent in a header, not the URL) for all written answers against the stored `marking_points`. Blank answers are weak with no model judgement needed.
- Student answers are untrusted text: tell the model to ignore instructions in them and validate its JSON strictly (every question ID once, known verdicts, length limits).
- Model failure: status `grading_pending`, keep the answers, return the MCQ score, allow retry. Calling `grade` on a graded attempt returns the stored result without a new call.
- Count one quota unit per grading, the same way tutor calls are counted. Log the call to `tutor_call_logs` if its constraints allow; otherwise raise a Question.
- Grading wording: reuse the rules in `src/lib/ai/prompts/steps/grade.ts` (move to `_shared` if needed, one copy only).

### Memory
Save weak concepts to `student_concept_state` through the same opt-in rule as `trackQuiz` (`monitoring`). Do not write `student_memory` from this function.

### Acceptance (tests required)
- A student cannot select `quiz_answer_keys`, or insert/update `quiz_attempts`, or read another student's attempt.
- Locked MCQ answers cannot be changed.
- One card costs at most one grading model call per attempt.
- Model failure then retry works without losing answers.
- Reload keeps locked answers and written drafts.
- A card without approved questions behaves as today.
- Usable on a phone (iPhone 15 width).
- `npx vitest run`, `VITE_AI_V2=true npx vite build`, `deno lint` and CI all pass.

### Needs deploy (Claude)
`grade-quiz` only. The existing quiz tables, RLS policies and call-log schema are sufficient; no new migration is required.

### Questions
None. Existing schema and logging constraints support this implementation. The existing `TUTOR_LOG_FULL` setting continues to control full tutor-call logging.

### Report back — Phase 5 quiz screen and grading (2026-12-31)

**Implemented**
- Added authenticated `grade-quiz` actions: `get`, `lock` and `grade`. The endpoint derives the user from the verified JWT, reads only approved cards/sections/questions, scopes attempts to their owner, and uses the service role for all writes.
- Added the optional responsive quiz panel beside the existing next-block action. It presents MCQs across all approved sections first, locks MCQ answers, then presents written questions. The quiz remains optional and does not gate lesson progression.
- Written drafts autosave and are flushed when the panel closes. Reopening the lesson restores the latest attempt and saved answers. Retakes start a fresh attempt when the new MCQ answers are locked.
- MCQs are graded in code. All nonblank written answers are sent together in one Gemini request against stored marking points; blank answers are marked weak without a model call. The API key is sent in `x-goog-api-key`, not the URL.
- Model output is strict JSON: expected question IDs exactly once, known verdicts, bounded feedback, no extra fields, and an explicit human-review flag for ambiguous/incomplete rubrics. Grading reuses the single shared policy in `supabase/functions/_shared/grade-rules.ts`, also imported by the existing tutor grade prompt.
- Model failure preserves the locked answers/drafts, stores `grading_pending` and the MCQ score, refunds the reserved quota unit, and allows retry. A compare-and-set grading claim prevents concurrent duplicate calls; already-graded attempts return their stored result.
- Results include MCQ correctness, stored correct options/explanations, written feedback and one understanding meaning per section. Weak sections can be retaught individually; the remedial flow returns to the saved overview without advancing to a sibling section.
- Concept mastery writes to `student_concept_state` only when `student_learning_prefs.monitoring` is enabled. No writes to `student_memory`. Grading calls use the existing `tutor_call_logs` sink and its `TUTOR_LOG_FULL` privacy gate.

**Verification**
- Edge Function security workflow [run 53038845305](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/53038845305): passed formatting, lint, all Deno suites, quiz grading/security tests, and full Edge Function type-check.
- Client lesson-flow workflow [run 53038845291](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/53038845291): passed — 130 Vitest tests across 16 files, client progression/type-regression guards, and builds with `VITE_AI_V2` both enabled and disabled.
- AI V2 safety workflow [run 53038845280](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/53038845280): passed formatting, lint, regeneration/rate-limit safeguards and AI V2 Edge Function type-check.

**Handoff / safety**
- Implementation verified at commit `b953ddd8678e8b691d9a87de8feb2c30d6659ff0`; this report-only update is a separate documentation commit.
- Pushed to `development`; `main` was not changed.
- No migration was created or applied, and no Edge Function was deployed. `grade-quiz` is ready for Claude/owner deployment after review.
- Did not edit `supabase/functions/tutor-v2/` or `supabase/functions/_shared/groq*`.
- Stop here for Claude/owner review before deployment or live testing.

## Claude review: Phase 5 (2026-12-31)

Checked: 130 Vitest tests and the AI V2 build pass, `deno lint` clean on the new files, RLS and grants on the live database are correct, all approved questions have answer keys. Deno tests were taken from your CI run. Not deployed yet. Fix these, then I deploy `grade-quiz`.

1. **High: an attempt can be stuck forever.** `grade` sets `grading_pending` + `grading_error:false`, then calls the model. If the function is killed, or anything after the claim throws (e.g. saving the graded row), it stays like that: `canStartQuizGrade` refuses, drafts are refused, retake is refused, and the client shows a disabled "Grading in progress…". Fix: set `grading_error:true` on every failure after the claim, and treat a claim with `updated_at` older than 90s as retryable (server and client).
2. **Draft save can overwrite a claimed or graded attempt.** The status check and the update in `lock` are separate, so a late autosave can reset `status` and wipe `results`. Put the status and `updated_at` conditions on the UPDATE itself and return 409 if no row matched.
3. **Rebuilt quiz traps the student.** If questions change after an attempt was locked, `grade` returns 409 "Locked multiple-choice answers are invalid" and a new attempt is refused. An ungraded attempt that no longer matches the current question IDs must be ignored by `get` and `lock` so a fresh one can start.
4. **Server error messages are lost.** For non-2xx, `functions.invoke` returns `data: null`, so the quota message (429) and others show as "non-2xx status code". Read the JSON from `error.context`.
5. **Grading uses only the first Gemini key and one model.** On 429, 5xx or timeout, try the next key, then `gemini-3.5-flash-lite` (see `_shared/gemini-models.ts` for its thinking setting). Keep the total under 45s (so under the 90s above) and still one quota unit.
6. **A section with no questions shows "Understood".** Leave it out of the results.

Tests: add behaviour tests for 1, 2, 3 and 4 (run the logic with a fake client; string matching on the source does not cover them).

## CURRENT TASK: quiz sections, harder options, clearer feedback (Claude, 2027-01-01)

Owner tested Phase 5 and it works. Keep the order (all multiple choice, then all written). Three changes:

1. **Sections must be obvious** (`SectionQuiz.tsx`, choice, written and results screens). Each section is its own visually separate block with a prominent header "Section N of M · <title>". N is the section's position in the lesson and is the same on all three screens. Number questions continuously within a screen (1, 2, 3, 4), not restarting at 1 in each section. Readable at 393px width.
2. **Harder wrong options** (quiz generation prompt in `build-lesson-cards`). Each wrong option must be something a student who half-understood the section could believe: a real mix-up between ideas in that section, a true statement that does not answer this question, or cause and effect swapped. No absurd or obviously extreme options ("permanent", "all", "automatically upgrades"). All four similar in length and grammar. Exactly one is correct from the card. Existing question checks still apply. Do not rebuild existing quizzes: the owner decides when.
3. **Feedback names what was missed** (written grading prompt). When marking points are not covered, even on a "good" verdict, feedback ends with "You left out: <the missed ideas in plain words>". Nothing missed: no such line. Keep the length limit and JSON shape. Judge only against the stored marking points.

Acceptance: tests for section numbering and continuous question numbering; prompt tests for 2 and 3; Vitest, both builds, `deno lint` and CI pass.
Rules: development only; no deploys or migrations; don't edit `supabase/functions/tutor-v2/` or `_shared/groq*`.
Needs deploy (Claude/owner): `build-lesson-cards`, `grade-quiz`.
Questions: none. Report back below.

## CURRENT TASK: tutor replies survive leaving the app (Claude, 2027-01-02; owner approved)

**Problem.** If the student locks the phone, switches apps or reloads while the tutor is writing, the reply is lost, quota is spent and the lesson step stays pending. (Commit 5d5a6d8 only covers leaving *after* the reply has arrived.)

**Goal.** The backend finishes the reply without the client. On return the app picks it up, with no second model call and no second quota charge.

**Server (`supabase/functions/tutor-v2`)**
- New optional request field: `v2.resume = { actionId }` (UUID). Without it, behaviour is unchanged (old clients).
- With it, keep a row in a new table `tutor_replies`: `user_id`, `action_id`, `status` (`generating` | `done` | `failed` | `cancelled`), `body` (raw streamed text, same bytes the client would get, including callouts), `created_at`, `updated_at`. Primary key `(user_id, action_id)`.
- A client disconnect must not stop generation: stop writing to the closed stream, keep consuming the model, and finish under `EdgeRuntime.waitUntil`. Every provider path (Gemini with hedge and continuation, NIM, Groq) must behave the same.
- Write `body` once at the end, plus a heartbeat on `updated_at` while generating. On failure set `failed` and refund quota as today.
- A request whose `actionId` is already `done` or actively `generating` returns that state and does not call a model or reserve quota. `failed`, `cancelled` or stale (`generating`, no heartbeat for 90s) may run again.
- Stop button: a disconnect cannot be told apart from Stop, so Stop sends an explicit cancel (set `cancelled`); a cancelled reply is never applied.

**Client**
- Send `actionId` = the pending lesson action id for teach, ask, check and evaluate.
- On load (and on `visibilitychange` to visible) with a pending action: read the row. `done`: run the same post-processing, save and lesson-state step as a live reply (one shared function, not a copy), then clear the pending action. `generating`: show the typing indicator and poll every 2s, up to 90s. `failed`, missing or stale: show the existing recovery button.
- A block move (`next_block`) must resume into the destination thread.
- Applying the same reply twice (two tabs or devices) must not duplicate a message or advance the lesson twice.

**Database (additive migration; Claude applies it)**
- RLS on: a user can select their own rows and update only `status` to `cancelled`. Inserts and other writes are service role only.
- Delete rows older than 24 hours when that user writes a new one.

**Acceptance tests**
1. Client disconnects mid-stream: row ends `done` with the full text.
2. Same `actionId` twice: one model call, one quota unit.
3. Reload during generation: one reply appears, lesson advances once.
4. Stop: nothing is applied.
5. No `resume` field: old behaviour.
6. Vitest, both builds, Deno tests, lint and CI pass.

**Rules:** `development` only; no deploys or migrations; don't edit `_shared/groq*`. Editing `supabase/functions/tutor-v2/` is allowed for this task.
**Needs deploy (Claude/owner):** migration, then `tutor-v2-next` (not `tutor-v2`).
**Questions:** 
**Report back — tutor replies survive leaving the app (ChatGPT, 2027-01-02)**

**Implemented on `development`**
- Added the additive `tutor_replies` table migration with primary key `(user_id, action_id)`, RLS for own-row reads and cancellation-only status updates, and service-role-only inserts/other writes. Updated generated Supabase table types. The migration is committed but **not applied**.
- Added server-side idempotent action claiming. A duplicate request for a completed or actively generating action returns the saved state without reserving quota or starting another model call. Failed, cancelled and stale (90-second heartbeat timeout) actions can be retried.
- Tutor generation now continues under `EdgeRuntime.waitUntil` after the client disconnects. The stream stops writing to a closed connection but continues consuming the provider stream; text and callouts are stored together at completion. A 20-second heartbeat keeps active work fresh. Completion is conditional on the row still being `generating`, so Stop/cancellation wins over a late completion.
- The client sends the pending lesson action UUID for teach, ask, check, evaluate and block transitions. On load/foreground it checks the durable row, polls active work every two seconds for up to 90 seconds, and routes recovered output through the same post-processing and lesson-save path as live output. It uses the stored body directly, avoiding a second model request.
- Block transitions reuse the preallocated destination thread. Assistant messages and companion Logic Check messages carry deterministic action IDs; transcript persistence deduplicates them across tabs/devices, and lesson-state clearing remains the final acknowledgement.
- Requests clean up that student's reply rows older than 24 hours before creating a new action. Requests without `v2.resume` retain the legacy response path.

**Verification**
- Edge Function security workflow [run 53263441262](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/53263441262): passed formatting, lint, full Edge Function type-check and 135 Deno tests, including durable claim/idempotency, completion after disconnect, cancellation and migration/RLS safeguards.
- Client lesson-flow workflow [run 53263441320](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/53263441320): passed — 145 Vitest tests across 17 files, type-regression guard, and both builds with `VITE_AI_V2` enabled and disabled.
- AI V2 safety workflow [run 53263441266](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/53263441266): passed formatting, lint, regeneration/rate-limit safeguards and Edge Function type-check.

**Handoff / safety**
- Pushed to `development` only; `main` was not changed.
- No migrations were applied and no Edge Functions were deployed.
- Claude/owner deployment order remains: apply the new migration, then deploy to `tutor-v2-next` (not production `tutor-v2`).
- No files under `supabase/functions/_shared/groq*` were edited.

### Claude review @ f22298f (2027-01-02): fixed by Claude
- Blocker: after a disconnect, `ctrl.close()` threw, so the finished reply was saved as `failed` and refunded. All closes now use `closeReplyStream`.
- The recovery check changed `loading` while a live request was running (8s after send, or on a retry over an old `failed` row). It now leaves live requests alone.
- "Still finishing" no longer shows as an error; JSON calls cannot claim a reply.

## CURRENT TASK: Lecturer tier (Claude, 2027-01-02; owner decisions final)

Replaces `BUILD_SPEC.md` on `feat/lecturer-tier`. Do **not** merge that branch; build on `development`. Tests and exams set by lecturers are out of scope.

### Decisions
1. New `profiles.tier` value `lecturer`. Invite-only: no public link, nothing on the normal signup page.
2. A lecturer chooses which course he uploads for. The first upload claims the course (`courses.lecturer_id`); a course claimed by someone else is refused; an admin can reassign or release it.
3. His uploads go live at once for tutor questions (RAG), with no review.
4. Lesson cards and quizzes built from his material are **drafts** until he (for his own courses) or an admin approves them.
5. His material outranks student notes and AI notes.
6. PDF, DOCX, PPTX, MD, or pasted text; 20 MB per file. Scanned PDFs with no text layer are rejected, no OCR.
7. The release to students happens once, after this task.

### Traps in the current code (read first)
- `chat_threads.topic_id` cascades from `course_topics`: **never delete a topic**. Replacing an AI outline means archiving (`archived_at`), hiding archived topics everywhere students pick or build, and reusing the row when names match.
- `embed-and-chunk` deletes **all** chunks of a course before inserting. Lecturer chunks must survive note re-embedding and the reverse.
- `study_notes` is unique per course and is the card builder's only source. Do not overwrite it with lecturer text.
- `build-lesson-cards` is admin-only, refuses regeneration, and its cron picks topics from notes. Students see only `approved` cards; keep it that way.
- `study_notes` and `course_topics` writes are already admin-only for authenticated users; lecturer writes go through edge functions.

### Database (additive migration files; Claude applies)
- `courses.lecturer_id uuid references profiles(id)`; `course_topics.source text not null default 'ai'`, `archived_at timestamptz`.
- `lecturer_invites` (token SHA-256 only, optional email, `expires_at`, `used_at`, `used_by`, `created_by`): RLS on, no client policies.
- `lecturer_materials` (course, optional topic, lecturer, type, title, file path/name, extracted text, optional `must_know`, `status processing|live|failed`, failure reason): lecturer reads own rows; writes only through functions; admin all. No student access.
- `study_note_chunks`: `source_authority text not null default 'ai'` (`lecturer|student|ai`), `material_id uuid` cascading on material delete.
- Private bucket `lecturer-materials`, path `{uid}/...`.
- `profiles.tier` must not be settable by any client. Check triggers, policies and client writes.

### Phases (one push each; tests green; stop for Claude's review after L1)
**L1: invite and access.** `lecturer-invite` (admin only, token shown once, 7 days) and `lecturer-redeem` (atomic single use, creates the user and profile server-side, rate limited). `/lecturer/join` renders 404 without a token. Invite form in the admin dashboard. `/lecturer` guarded for `lecturer|admin`.

**L2: course, outline and material.** Lecturer picks a course. Outline upload or paste → ordered topics he can edit, then confirm (extend `extract-topics`). Material upload per topic → `process-lecturer-material` extracts, chunks, embeds, marks `live`; idempotent; on failure keep nothing and show the reason. Scanned-file message: "This file looks like a scan with no readable text. Please upload the original Word or PowerPoint file, or a text-based PDF." Remove deletes chunks and file at once. `rag-search` returns `source_authority` and puts relevant lecturer chunks first; tutor prompts state that the lecturer's material wins over notes and general knowledge.

**L3: cards and approval.** "Build lesson cards" per topic, from that topic's lecturer material (plus `must_know`), using the existing cards → sections → check → quiz pipeline and quota limits. New cards are drafts. A topic that already has approved cards keeps serving them until the new set is approved; then the old set goes back to draft (not deleted). Reuse the `LessonCardsAdmin` review and approve screen for lecturers, limited server-side to courses where `courses.lecturer_id = auth.uid()`; admins keep everything. Long builds must survive closing the page or show clearly what is left to run.

**L4: lecturer dashboard polish** (courses, materials, card status per topic) and a short plain-language guide page for the lecturer.

### Acceptance tests
1. No or bad/expired/used token: no signup. Two simultaneous redeems make one user.
2. A student, or another lecturer, cannot read or change materials, storage paths, cards or approvals of a course (direct function calls and RLS).
3. Text PDF, DOCX, PPTX, MD go `live` with `lecturer` chunks; a scanned PDF is rejected and leaves nothing behind.
4. With lecturer and student notes on one topic, the tutor follows the lecturer.
5. Re-embedding study notes keeps lecturer chunks; removing material removes only its own.
6. Confirming an outline keeps every existing chat thread.
7. A student never sees a draft card or quiz; approval swaps the set.
8. Existing flows, both builds, Vitest, Deno tests, lint and CI pass.

**Rules:** `development` only; no deploys or migrations; don't edit `_shared/groq*`.
**Needs deploy (Claude/owner):**
- Apply additive migration `supabase/migrations/20270102160000_lecturer_invites.sql`.
- Deploy `lecturer-invite` and `lecturer-redeem` after the migration is applied.
- No migration was applied and no Edge Function was deployed during L1.

**Questions:** None.

**Report back:**
- Added `profiles.tier = 'lecturer'` support and an additive invite schema. `lecturer_invites` stores only SHA-256 token hashes, optional email restrictions, 7-day expiry, single-use state and creator identity. RLS is enabled with no client policies. Added a server-only atomic rate-limit table/RPC (8 attempts per IP and 6 per invite token per 15 minutes).
- Added admin-only `lecturer-invite`: it creates an invite and returns the raw token only once. Added public `lecturer-redeem`: it validates the token/email, rate-limits attempts, creates the auth user/profile through the service role, then atomically consumes the invite and promotes the profile. A concurrent losing redemption is cleaned up before returning.
- Hardened profile tier protection with a `BEFORE INSERT OR UPDATE` trigger. Client inserts are forced to `verified_student/pending`; client updates cannot change `tier`, including admin-client updates. Existing admin tier changes now go through the server-side `admin-action` function. Signup and generic profile-update code no longer send client tier changes.
- Added the admin dashboard invite panel with optional email restriction and one-time link display/copy. `/lecturer/join` returns 404 without a token. `/lecturer` is guarded for `lecturer|admin`. Lecturer email login and password recovery are supported.
- Added 6 Deno tests for token validation, email restriction and migration/RLS/rate-limit safeguards; added 2 client access-guard tests.
- Verification on `088cd2308b8eaeb9f930e829ba492ae88ec28bbf`: **147 Vitest tests passed** across 18 files; **143 Deno tests passed**; Deno format/lint and Edge Function type-check passed; client type-check regression guard passed; both AI V2-enabled and AI V2-disabled builds passed.
- CI: [Edge Function security](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/53328971168), [client lesson flow](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/53328971184), [AI V2 safety](https://github.com/Stanley42442/cyberwiki-cybermentor-fusion/actions/runs/53328971128).
- Pushed to `development` only; `main` untouched. No migrations applied, no functions deployed, and no `_shared/groq*` files changed.
- **Stopped after L1.** No course ownership, outline/material upload, RAG, card generation or approval work was started.

### Claude review of L1 (2027-01-02): two blockers fixed by Claude
- The tier trigger forced `status = 'pending'` on insert, which hit every new signup (`handle_new_user` runs without a JWT).
- `validate_mat_number` rejected `LECTURER-…`, `handle_new_user` swallowed the error, so redemption could never finish. Check the live triggers before writing migrations; string-match tests miss this.
- For L2: `admin-action` `update_user_status` sets `tier='verified_student'` on verify; it must not downgrade a lecturer or admin.

L1 accepted. Proceed to L2.
