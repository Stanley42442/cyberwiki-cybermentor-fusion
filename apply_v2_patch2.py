#!/usr/bin/env python3
"""v2 patch 2: stream the topic intro through tutor-v2 (it was a non-streaming call that waited for the whole reply).
Run from the project root:  python3 apply_v2_patch2.py   (safe to re-run)"""
import pathlib
p = pathlib.Path('src/pages/CourseTutorPage.tsx'); s = p.read_text()
if 'v2: stream the intro' in s:
    print('already patched, skipping'); raise SystemExit
old = "      const reply = await callAI(sessionPrompt, [{ role: 'user', content: intro }], setAiUsage, 'chat');\n"
assert s.count(old) == 1, 'anchor not found exactly once'
new = """      let reply: string;
      if (AI_V2) {
        // v2: stream the intro through tutor-v2 so the first words appear in 1-2s instead of
        // waiting for the whole reply (the old non-streaming call took 70s in testing).
        streamRecvRef.current = ''; streamDispRef.current = ''; streamDoneRef.current = false;
        setStreamingContent('');
        const drainDone = startDrain();
        try {
          reply = await callAIStream(sessionPrompt, [{ role: 'user', content: intro }], (partial) => {
            if (partial === '') { streamRecvRef.current = ''; streamDispRef.current = ''; return; }
            const midx = partial.indexOf('[RESPONSE_START]');
            if (midx !== -1) streamRecvRef.current = partial.slice(midx + 17).trimStart();
          }, setAiUsage, 'chat');
        } catch (streamErr) {
          if (streamTimerRef.current) { clearInterval(streamTimerRef.current); streamTimerRef.current = null; }
          setStreamingContent(null);
          throw streamErr;
        }
        streamRecvRef.current = stripAIThinking(reply);
        streamDoneRef.current = true;
        await drainDone;
        setStreamingContent(null);
      } else {
        reply = await callAI(sessionPrompt, [{ role: 'user', content: intro }], setAiUsage, 'chat');
      }
"""
p.write_text(s.replace(old, new)); print('patched')
