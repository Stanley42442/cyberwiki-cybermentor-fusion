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

## 5. Report back (fill in when done)
- What changed (files):
- What you could not do:
- Needs deploy:

## 6. Questions (ChatGPT writes here; Claude or the owner answers)
Format: `Q1 [blocking | not blocking]: question` then `A1: answer`. Continue with everything not blocked.
(none yet)
