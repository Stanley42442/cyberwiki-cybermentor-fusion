// supabase/functions/validate-contribution/index.ts
// Validates a student contribution using the Gemini model chain.
// Returns specific, actionable rejection reasons — not generic flags.
// Signals isFastTrack auto-approval for trusted_contributor and admin tiers.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { checkContributionAccess } from '../_shared/contribution-access.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// ── Gemini key pool ───────────────────────────────────────────────────────────
function parseGeminiKeys(): string[] {
  return (Deno.env.get('GEMINI_API_KEYS') ?? '')
    .split(',').map(k => k.trim()).filter(Boolean);
}

// ── Single Gemini call (non-streaming) ───────────────────────────────────────
async function callGemini(keys: string[], prompt: string, system: string): Promise<string> {
  const MODELS = ['gemma-4-31b-it', 'gemini-3.1-flash-lite'];
  for (const modelId of MODELS) {
    for (const key of keys) {
      try {
        const r = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent?key=${key}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              system_instruction: { parts: [{ text: system }] },
              contents: [{ role: 'user', parts: [{ text: prompt }] }],
              generationConfig: { maxOutputTokens: 512, temperature: 0.1 },
            }),
          }
        );
        if (r.status === 429) {
          console.warn(`[validate] ${modelId} rate-limited on configured key, trying next`);
          continue;
        }
        if (!r.ok) {
          console.warn(`[validate] ${modelId} HTTP ${r.status} on configured key`);
          break;
        }
        const text = (await r.json())?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
        if (text) return text;
      } catch (e) {
        const msg = String((e as Error)?.message ?? '');
        if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
          console.warn(`[validate] ${modelId} rate-limit exception on configured key`);
          continue;
        }
        console.warn(`[validate] ${modelId} threw:`, msg);
        break;
      }
    }
  }
  throw new Error('callGemini: all models and keys exhausted');
}

// ── DB helpers ────────────────────────────────────────────────────────────────
async function updateContributionStatus(
  contributionId: string,
  status: 'ai_accepted' | 'ai_rejected' | 'admin_approved',
  rejectionReason: string | undefined,
  qualityScore: number
) {
  const adminClient = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  );
  const { error } = await adminClient
    .from('contributions')
    .update({
      status,
      ai_rejection_reason: rejectionReason ?? null,
      accuracy_score: qualityScore,
      updated_at: new Date().toISOString(),
    })
    .eq('id', contributionId);

  if (error) {
    console.error('[validate] Failed to update contribution status:', error.message);
  } else {
    console.log(`[validate] ${contributionId} → ${status}`);
  }
}

async function getContributorTier(userId: string): Promise<string | null> {
  const adminClient = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  );
  const { data } = await adminClient
    .from('profiles')
    .select('tier')
    .eq('id', userId)
    .maybeSingle();
  return data?.tier ?? null;
}

// ── Main handler ──────────────────────────────────────────────────────────────
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  const authHeader = req.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return new Response(JSON.stringify({ error: 'Unauthorised' }), {
      status: 401, headers: { ...cors, 'Content-Type': 'application/json' },
    });
  }

  const sbAuth = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  );
  const { data: { user }, error: authErr } = await sbAuth.auth.getUser(
    authHeader.replace('Bearer ', '')
  );
  if (authErr || !user) {
    return new Response(JSON.stringify({ error: 'Unauthorised — invalid session' }), {
      status: 401, headers: { ...cors, 'Content-Type': 'application/json' },
    });
  }

  try {
    const {
      contributionId,
      title: submittedTitle,
      content: submittedContent,
      contentType: submittedContentType,
      courseTitle,
      courseCode,
    } = await req.json();

    const { data: callerProfile } = await sbAuth
      .from('profiles')
      .select('tier')
      .eq('id', user.id)
      .maybeSingle();
    const callerTier = callerProfile?.tier;

    // The service-role client bypasses RLS. Bind every persisted validation
    // result to the authenticated owner (or an administrator), and use the
    // database copy as the authoritative source of content.
    let title = submittedTitle;
    let content = submittedContent;
    let contentType = submittedContentType;
    if (contributionId) {
      const { data: contribution, error: contributionError } = await sbAuth
        .from('contributions')
        .select('id, author_id, title, content, content_type, status')
        .eq('id', contributionId)
        .maybeSingle();

      if (contributionError || !contribution) {
        return new Response(JSON.stringify({ error: 'Contribution not found' }), {
          status: 404, headers: { ...cors, 'Content-Type': 'application/json' },
        });
      }
      const access = checkContributionAccess(
        user.id,
        callerTier,
        contribution.author_id,
        contribution.status,
        'validate',
      );
      if (access === 'forbidden') {
        return new Response(JSON.stringify({ error: 'Forbidden' }), {
          status: 403, headers: { ...cors, 'Content-Type': 'application/json' },
        });
      }
      if (access === 'invalid_status') {
        return new Response(JSON.stringify({ error: 'Contribution is not in a reviewable state' }), {
          status: 409, headers: { ...cors, 'Content-Type': 'application/json' },
        });
      }
      title = contribution.title;
      content = contribution.content;
      contentType = contribution.content_type;
    }

    if (!title || !content) {
      return new Response(JSON.stringify({ error: 'Missing title or content' }), {
        status: 400, headers: { ...cors, 'Content-Type': 'application/json' },
      });
    }

    const isPdf = contentType === 'pdf';
    const minChars = isPdf ? 30 : 50;
    const minWords = isPdf ? 10 : 20;
    const words = content.split(/\s+/).filter(Boolean);
    const hardIssues: string[] = [];

    // ── Hard structural checks (no AI needed) ────────────────────────────────
    if (content.length < minChars)
      hardIssues.push(`Content is too short — only ${content.length} characters. A meaningful contribution needs at least ${minChars}.`);
    if (title.length < 5)
      hardIssues.push(`Title "${title}" is too short. Use a descriptive title that tells students what the content covers.`);
    if (title.length > 200)
      hardIssues.push('Title exceeds the 200-character limit. Shorten it to the main topic.');
    if (words.length < minWords)
      hardIssues.push(`Content has only ${words.length} words. A useful study contribution needs at least ${minWords} words.`);
    if (/(.)\\1{10,}/.test(content))
      hardIssues.push('Content contains repeated characters (e.g. "aaaaaaa"). This looks like a test submission or accidental input.');

    if (hardIssues.length > 0) {
      if (contributionId) {
        await updateContributionStatus(contributionId, 'ai_rejected', hardIssues.join(' | '), 0);
      }
      return new Response(JSON.stringify({
        isValid: false,
        issues: hardIssues,
        qualityScore: 0,
        isRelevant: false,
        relevanceReason: 'Failed structural checks before AI review.',
        validatedAt: new Date().toISOString(),
      }), { headers: { ...cors, 'Content-Type': 'application/json' } });
    }

    // ── AI quality and relevance review ──────────────────────────────────────
    const KEYS = parseGeminiKeys();
    let isValid = true;
    let isRelevant = true;
    let qualityScore = 0.5;
    let relevanceReason = '';
    const aiIssues: string[] = [];

    if (KEYS.length > 0 && courseTitle) {
      try {
        const sample = content.slice(0, isPdf ? 4000 : 3000);
        const raw = await callGemini(
          KEYS,
          `You are reviewing a student contribution submitted to the CyberWiki platform for UNIPORT's Cybersecurity department.

Course: ${courseCode} — ${courseTitle}
Content type: ${contentType}
Title: "${title}"
Content (first ${sample.length} of ${content.length} chars):
"""
${sample}
"""

Evaluate this contribution on three dimensions:

1. RELEVANCE — Is this content actually about ${courseCode} — ${courseTitle}? Be lenient for PDF uploads (formatting artefacts are expected). Only mark irrelevant if the content is clearly about a completely different subject.

2. QUALITY — Is this genuine academic content a student could learn from? Look for: coherent explanations, technical accuracy, proper structure. Not perfect grammar — this is student work.

3. ISSUES — If you find problems, describe them SPECIFICALLY. Do not write generic phrases like "content quality is low" or "lacks depth". Instead write exactly what is wrong:
   - WRONG: "The content is not detailed enough."
   - RIGHT: "The section on AES encryption only states that it uses a 128-bit key but does not explain the key schedule, the SubBytes step, or why AES replaced DES — a student cannot learn the algorithm from this."
   Another example:
   - WRONG: "Content may not be relevant."
   - RIGHT: "This content describes general project management principles (Agile sprints, Scrum ceremonies) with no connection to cybersecurity, data security, or any topic in ${courseCode}."

Respond ONLY with valid JSON, no markdown fences:
{
  "isRelevant": true or false,
  "relevanceReason": "specific explanation if false, empty string if true",
  "qualityScore": 0.0 to 1.0,
  "qualityIssues": ["specific issue 1", "specific issue 2"],
  "summary": "one sentence describing what this contribution covers"
}`,
          'Return only valid JSON. No markdown, no fences, no preamble.'
        );

        // Strip markdown fences if model added them despite instructions
        const clean = raw.trim().replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
        const parsed = JSON.parse(clean);

        isRelevant     = parsed.isRelevant !== false;
        relevanceReason = parsed.relevanceReason ?? '';
        qualityScore   = typeof parsed.qualityScore === 'number' ? parsed.qualityScore : 0.5;

        if (Array.isArray(parsed.qualityIssues)) {
          aiIssues.push(...parsed.qualityIssues.filter((s: unknown) => typeof s === 'string' && s.trim()));
        }

        // Relevance failure is a hard block — not just a flag
        if (!isRelevant && relevanceReason) {
          aiIssues.unshift(`Relevance: ${relevanceReason}`);
        }

      } catch (e) {
        console.error('[validate] Gemini call failed, using fallback:', (e as Error).message);
        // Fallback heuristic score
        qualityScore = Math.min(1, Math.max(0,
          (Math.min(words.length, 200) / 200) * 0.4 +
          (content.includes('\n') ? 0.2 : 0) +
          (title.length >= 10 ? 0.2 : 0.1) +
          0.2
        ));
        if (isPdf) qualityScore = Math.max(qualityScore, 0.4);
      }
    } else {
      // No Gemini keys — basic heuristic only
      qualityScore = Math.min(1, Math.max(0,
        (Math.min(words.length, 200) / 200) * 0.4 +
        (content.includes('\n') ? 0.2 : 0) +
        (title.length >= 10 ? 0.2 : 0.1) +
        0.2
      ));
      if (isPdf) qualityScore = Math.max(qualityScore, 0.4);
    }

    isValid = aiIssues.length === 0 && qualityScore >= 0.3;
    const allIssues = [...hardIssues, ...aiIssues];

    // ── Fast-track: auto-approve trusted contributors and admins ─────────────
    const tier = callerProfile?.tier ?? null;
    const isFastTrack = tier === 'trusted_contributor' || tier === 'admin';
    const finalStatus = isValid && isFastTrack ? 'admin_approved' : isValid ? 'ai_accepted' : 'ai_rejected';

    if (contributionId) {
      await updateContributionStatus(
        contributionId,
        finalStatus,
        isValid ? undefined : allIssues.join(' | '),
        Math.round(qualityScore * 100) / 100
      );
    }

    return new Response(JSON.stringify({
      isValid,
      isFastTrack,
      finalStatus,
      issues: allIssues,
      qualityScore: Math.round(qualityScore * 100) / 100,
      isRelevant,
      relevanceReason,
      validatedAt: new Date().toISOString(),
    }), { headers: { ...cors, 'Content-Type': 'application/json' } });

  } catch (e) {
    console.error('[validate] Fatal:', e);
    return new Response(JSON.stringify({ error: 'Validation failed', details: String(e) }), {
      status: 500, headers: { ...cors, 'Content-Type': 'application/json' },
    });
  }
});
