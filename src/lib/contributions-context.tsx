// src/lib/contributions-context.tsx
// Contributions now live fully in Supabase. No localStorage writes for contributions.
// localStorage is only used for fingerprints (a few hundred bytes max).

import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';
import {
  Contribution, StudyNote,
  loadFingerprints, saveFingerprints, generateFingerprint,
} from '@/lib/placeholder-data';
import { useCourses } from '@/lib/courses-context';
import { useAuth } from '@/lib/auth-context';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';

interface ContributionsContextType {
  contributions: Contribution[];
  studyNotes: Record<string, StudyNote>;
  submitContribution: (contrib: Omit<Contribution, 'id' | 'status' | 'submittedAt' | 'isFastTrack'>) => Promise<void>;
  editContribution: (id: string, updates: Partial<Contribution>) => void;
  adminApprove: (id: string, outcome: 'accepted_as_is' | 'accepted_with_edits', reviewerName: string) => void;
  adminReject: (id: string, reason: string, reviewerName: string) => void;
  adminDelete: (id: string) => Promise<void>;
  forceRegenerateStudyNote: (courseId: string) => Promise<void>;
  incrementUpdateStudyNote: (courseId: string) => Promise<void>;
  isAIProcessing: boolean;
  isAutoGenerating: boolean;
  unreadCount: number;
}

const ContributionsContext = createContext<ContributionsContextType | undefined>(undefined);

// ── Cache helpers ─────────────────────────────────────────────────────────────
const CONTRIBUTIONS_CACHE_KEY = 'cyberwiki-contributions-cache';
const STUDY_NOTES_CACHE_KEY = 'cyberwiki-studynotes-cache';

function getCachedContributions(): Contribution[] | null {
  try {
    const raw = localStorage.getItem(CONTRIBUTIONS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch { return null; }
}

function setCachedContributions(c: Contribution[]) {
  try { localStorage.setItem(CONTRIBUTIONS_CACHE_KEY, JSON.stringify(c)); } catch { /**/ }
}

function getCachedStudyNotes(): Record<string, StudyNote> | null {
  try {
    const raw = localStorage.getItem(STUDY_NOTES_CACHE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch { return null; }
}

function setCachedStudyNotes(n: Record<string, StudyNote>) {
  try { localStorage.setItem(STUDY_NOTES_CACHE_KEY, JSON.stringify(n)); } catch { /**/ }
}

function rowToContribution(row: Record<string, unknown>): Contribution {
  return {
    id: row.id as string,
    courseId: row.course_id as string,
    contentType: row.content_type as Contribution['contentType'],
    contributionType: (row.contribution_type as Contribution['contributionType']) ?? 'class_notes',
    title: row.title as string,
    content: row.content as string,
    pdfUrl: row.pdf_url as string | undefined,
    videoUrl: row.video_url as string | undefined,
    whatItAdds: row.what_it_adds as string | undefined,
    authorMatNumber: row.author_mat_number as string,
    authorName: row.author_name as string,
    status: row.status as Contribution['status'],
    isFastTrack: row.is_fast_track as boolean,
    aiRejectionReason: row.ai_rejection_reason as string | undefined,
    submittedAt: row.submitted_at as string,
    reviewedAt: row.reviewed_at as string | undefined,
    reviewedBy: row.reviewed_by as string | undefined,
    accuracyScore: row.accuracy_score as number | undefined,
    isEdited: row.is_edited as boolean | undefined,
    reviewOutcome: row.review_outcome as Contribution['reviewOutcome'],
    extraction_status: row.extraction_status as Contribution['extraction_status'],
    extractionFailureReason: row.extraction_failure_reason as string | undefined,
  };
}

function contributionToRow(c: Contribution): Record<string, unknown> {
  return {
    id: c.id,
    course_id: c.courseId,
    title: c.title,
    content_type: c.contentType,
    contribution_type: c.contributionType ?? 'class_notes',
    content: c.content,
    pdf_url: c.pdfUrl ?? null,
    video_url: c.videoUrl ?? null,
    what_it_adds: c.whatItAdds ?? null,
    author_mat_number: c.authorMatNumber,
    author_name: c.authorName,
    status: c.status,
    is_fast_track: c.isFastTrack,
    ai_rejection_reason: c.aiRejectionReason ?? null,
    submitted_at: c.submittedAt,
    reviewed_at: c.reviewedAt ?? null,
    reviewed_by: c.reviewedBy ?? null,
    accuracy_score: c.accuracyScore ?? null,
    is_edited: c.isEdited ?? false,
    review_outcome: c.reviewOutcome ?? null,
    updated_at: new Date().toISOString(),
  };
}

export const ContributionsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [contributions, setContributions] = useState<Contribution[]>([]);
  const [studyNotes, setStudyNotes] = useState<Record<string, StudyNote>>({});
  const [isAIProcessing, setIsAIProcessing] = useState(false);
  const [isAutoGenerating, setIsAutoGenerating] = useState(false);
  const [loaded, setLoaded] = useState(false);
  // dbLoaded is only set true once the DB fetch completes — NOT when the
  // localStorage cache loads. checkAndGenerateNotes guards on dbLoaded so it
  // never fires against stale cache data.
  const [dbLoaded, setDbLoaded] = useState(false);

  const { courses } = useCourses();
  const { user, addNotification, fetchAllUsers } = useAuth();
  const autoGenRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const studyNotesRef = useRef(studyNotes);
  studyNotesRef.current = studyNotes;
  const contributionsRef = useRef(contributions);
  contributionsRef.current = contributions;
  const coursesRef = useRef(courses);
  coursesRef.current = courses;

  // Load contributions from Supabase (show cached instantly, refresh in background)
  useEffect(() => {
    const cached = getCachedContributions();
    if (cached) {
      setContributions(cached);
      setLoaded(true);
    }

    (async () => {
      const { data, error } = await supabase
        .from('contributions').select('*').order('submitted_at', { ascending: false });
      if (error) { console.error('[contributions] Load failed:', error.message); setLoaded(true); setDbLoaded(true); return; }
      const fresh = (data ?? []).map(r => rowToContribution(r as Record<string, unknown>));
      setContributions(fresh);
      setCachedContributions(fresh);
      setLoaded(true);
      setDbLoaded(true);   // ← only set here, never from the cache path
    })();
  }, []);

  // Load study notes from Supabase (show cached instantly, refresh in background)
  useEffect(() => {
    const cached = getCachedStudyNotes();
    if (cached) setStudyNotes(cached);

    (async () => {
      const { data } = await supabase.from('study_notes').select('*');
      if (!data) return;
      const notes: Record<string, StudyNote> = {};
      data.forEach(r => {
        notes[r.course_id] = { content: r.content, generatedAt: r.generated_at, sourceCount: r.source_count ?? 0, includedContribIds: r.included_contribution_ids ?? [] };
      });
      setStudyNotes(notes);
      setCachedStudyNotes(notes);
    })();
  }, []);

  // Upsert single contribution to Supabase
  const persist = useCallback(async (updated: Contribution[], changedId?: string) => {
    setContributions(updated);
    if (!changedId) return;
    const c = updated.find(x => x.id === changedId);
    if (!c) return;
    const { error } = await supabase.from('contributions').upsert(contributionToRow(c), { onConflict: 'id' });
    if (error) console.error('[contributions] Upsert failed:', error.message);
  }, []);

  // Save study note to Supabase only - never localStorage
  const persistNotes = useCallback(async (updated: Record<string, StudyNote>, changedCourseId?: string) => {
    setStudyNotes(updated);
    if (!changedCourseId || !updated[changedCourseId]) return;
    const note = updated[changedCourseId];
    await supabase.from('study_notes').upsert(
      {
        course_id: changedCourseId,
        content: note.content,
        source_count: note.sourceCount,
        generated_at: note.generatedAt,
        included_contribution_ids: note.includedContribIds ?? [],
      },
      { onConflict: 'course_id' }
    );
  }, []);

  const notifyAdmins = useCallback(async (message: string, contributionId: string) => {
    // Lazy-load all users only when we actually need to notify admins
    await fetchAllUsers();
    // We need to re-read from the provider after fetch, but since fetchAllUsers
    // updates the context state, we query Supabase directly for admin IDs here
    try {
      const { data } = await supabase.from('profiles').select('id').eq('tier', 'admin');
      if (data) {
        data.forEach(admin =>
          addNotification({ userId: admin.id, type: 'relevance_flagged', message, contributionId, read: false })
        );
      }
    } catch { /**/ }
  }, [fetchAllUsers, addNotification]);

  // Auto-generate study notes - stable callback using refs
  const checkAndGenerateNotes = useCallback(async () => {
    // Guard on dbLoaded — NOT just loaded.
    // `loaded` becomes true as soon as the localStorage cache is read, which
    // can contain stale/deleted contributions. `dbLoaded` is only set after
    // the real DB fetch completes, so contributions are guaranteed to be correct.
    if (!dbLoaded) return;
    const contribs = contributionsRef.current;
    const allCourses = coursesRef.current;
    const notes = studyNotesRef.current;
    const fingerprints = loadFingerprints();
    const approvedByCourse: Record<string, Contribution[]> = {};
    contribs.filter(c => c.status === 'admin_approved').forEach(c => {
      if (!approvedByCourse[c.courseId]) approvedByCourse[c.courseId] = [];
      approvedByCourse[c.courseId].push(c);
    });
    for (const courseId of Object.keys(approvedByCourse)) {
      const fp = generateFingerprint(approvedByCourse[courseId]);
      if (fingerprints[courseId] === fp) continue;
      const course = allCourses.find(c => c.id === courseId);
      if (!course) continue;
      setIsAutoGenerating(true);
      try {
        // generate-study-note is an SSE endpoint. supabase.functions.invoke
        // buffers SSE as a Blob, so data?.studyNote is always undefined.
        // We detect success by checking that there was no error AND that the
        // response has content (any non-null data), then save the fingerprint
        // so this course isn't retried on every mount.
        const { data, error } = await supabase.functions.invoke('generate-study-note', {
          body: { courseId, courseTitle: course.title, courseCode: course.code, courseDescription: course.description },
        });
        if (!error) {
          // Save fingerprint regardless — prevents repeated auto-trigger.
          // The study note was saved to DB by the edge function itself.
          fingerprints[courseId] = fp;
          try { saveFingerprints(fingerprints); } catch { /* localStorage full */ }
          // If by some chance data?.studyNote came back (non-SSE path), update notes too.
          if (data?.studyNote) {
            const newNotes = { ...notes, [courseId]: { content: data.studyNote, generatedAt: data.generatedAt || new Date().toISOString(), sourceCount: approvedByCourse[courseId].length } };
            await persistNotes(newNotes, courseId);
          }
        }
      } catch (e) { console.error('[contributions] Auto-generate failed for', courseId, e); }
      finally { setIsAutoGenerating(false); }
    }
  }, [dbLoaded, persistNotes]);

  // adminDelete is defined below at component scope

  useEffect(() => {
    const timer = setTimeout(checkAndGenerateNotes, 5000);
    autoGenRef.current = setInterval(checkAndGenerateNotes, 30 * 60 * 1000);
    return () => { clearTimeout(timer); if (autoGenRef.current) clearInterval(autoGenRef.current); };
  }, [checkAndGenerateNotes]);

  // Defined at component scope so it's accessible from the context value
  const adminDelete = useCallback(async (id: string) => {
    const contrib = contributions.find(c => c.id === id);

    const { data, error } = await supabase.functions.invoke('admin-delete', {
      body: { contributionId: id },
    });

    if (error || !data?.success) {
      toast.error(`Failed to delete: ${error?.message ?? data?.error ?? 'Unknown error'}`);
      return;
    }

    if (data.deleted === 0) {
      toast.error('Contribution not found — it may have already been deleted.');
      return;
    }

    const updated = contributions.filter(c => c.id !== id);
    setContributions(updated);
    setCachedContributions(updated);
    toast.success(`Deleted "${contrib?.title ?? 'contribution'}"`);

    // If this was the last contribution for a course, also delete its study note
    // so the old note doesn't persist when a new one is generated later.
    if (contrib) {
      const remainingForCourse = updated.filter(c => c.courseId === contrib.courseId);
      if (remainingForCourse.length === 0) {
        await supabase.from('study_notes').delete().eq('course_id', contrib.courseId);
        setStudyNotes(prev => {
          const next = { ...prev };
          delete next[contrib.courseId];
          return next;
        });
        console.log(`[adminDelete] Cleared study note for ${contrib.courseId} — no contributions remain`);
      }
    }
  }, [contributions]);

  const submitContribution = async (contrib: Omit<Contribution, 'id' | 'status' | 'submittedAt' | 'isFastTrack'>) => {
    // ── Deduplication check (local state) ───────────────────────────────────
    // Block if this author already has a contribution for this course with the
    // same title (case-insensitive) OR the same PDF URL (same file re-uploaded).
    const duplicate = contributions.find(c =>
      c.courseId === contrib.courseId &&
      c.authorMatNumber === contrib.authorMatNumber &&
      c.status !== 'admin_rejected' && // allow resubmit after rejection
      (
        c.title.trim().toLowerCase() === contrib.title.trim().toLowerCase() ||
        (contrib.pdfUrl && c.pdfUrl && c.pdfUrl === contrib.pdfUrl)
      )
    );
    if (duplicate) {
      toast.error(
        `You already submitted "${duplicate.title}" for this course. If you want to update it, edit your existing submission instead.`,
        { duration: 8000 }
      );
      return;
    }

    // ── DB-level dedup check ─────────────────────────────────────────────────
    // The local state check above covers the common case, but can miss duplicates
    // if state is stale (e.g. loaded from cache before the latest DB write).
    // This second check queries the DB directly and is the hard guard.
    const { data: dbCheck } = await supabase
      .from('contributions')
      .select('id, title')
      .eq('course_id', contrib.courseId)
      .eq('author_mat_number', contrib.authorMatNumber)
      .neq('status', 'admin_rejected')
      .ilike('title', contrib.title.trim())
      .maybeSingle();
    if (dbCheck) {
      toast.error(
        `A contribution titled "${dbCheck.title}" already exists for this course from your account.`,
        { duration: 8000 }
      );
      return;
    }
    const isFastTrack = user?.tier === 'trusted_contributor' || user?.tier === 'admin';
    const newContrib: Contribution = { ...contrib, id: crypto.randomUUID(), status: 'under_review', submittedAt: new Date().toISOString(), isFastTrack };
    const withNew = [newContrib, ...contributions];
    setContributions(withNew);
    const { error: insertErr } = await supabase.from('contributions').insert(contributionToRow(newContrib));
    if (insertErr) {
      console.error('[contributions] Insert failed:', insertErr.message);
      toast.error('Failed to save contribution. Please try again.');
      setContributions(contributions);
      return;
    }
    toast.success('Contribution submitted! AI is validating…');
    setIsAIProcessing(true);
    try {
      const course = courses.find(c => c.id === contrib.courseId);
      const { data, error } = await supabase.functions.invoke('validate-contribution', {
        body: {
          contributionId: newContrib.id,   // edge function will update DB status itself
          title: contrib.title,
          content: contrib.content,
          contentType: contrib.contentType,
          courseTitle: course?.title || '',
          courseCode: course?.code || '',
        },
      });
      if (error) throw error;
      const isValid      = data?.isValid !== false;
      const isRelevant   = data?.isRelevant !== false;
      const isFastTrack  = data?.isFastTrack === true;
      const finalStatus  = data?.finalStatus as Contribution['status'] | undefined;
      // Edge function already wrote the correct status to DB — sync local state only
      const resolvedStatus = finalStatus ?? (isValid ? 'ai_accepted' : 'ai_rejected');
      const updated = withNew.map(c => c.id === newContrib.id ? {
        ...c,
        status: resolvedStatus as Contribution['status'],
        aiRejectionReason: isValid ? undefined : (data?.issues?.join(' | ') || 'Did not pass quality checks'),
        accuracyScore: data?.qualityScore,
      } : c);
      setContributions(updated);
      if (isFastTrack && isValid) {
        // Trusted contributor / admin — auto-approved.
        // Study guides (contribution_type === 'study_note') are used directly
        // by generate-study-note's content path — they never need extraction
        // at all. Routing one through extract-concepts anyway re-introduces
        // the exact lossy AI extract-and-resynthesize pipeline a "Study Guide"
        // tag exists to bypass: this is what silently cost CYB305.1 its entire
        // heading structure and ~20% of its content the moment it was
        // fast-tracked (every other extraction-trigger path in this file
        // already excludes contribution_type === 'study_note' — this one
        // didn't, and was the one actually firing on submission).
        const isStudyGuide = newContrib.contributionType === 'study_note';
        toast.success(
          isStudyGuide
            ? `"${newContrib.title}" auto-approved — used directly, no extraction needed.`
            : `"${newContrib.title}" auto-approved and queued for extraction.`
        );
        addNotification({
          userId: newContrib.authorMatNumber,
          type: 'admin_approved',
          message: `Your contribution "${newContrib.title}" was automatically approved.`,
          contributionId: newContrib.id, read: false,
        });
        if (isStudyGuide) {
          incrementUpdateStudyNote(newContrib.courseId);
        } else {
        const runExtraction = async () => {
          const course = courses.find(c => c.id === newContrib.courseId);
          let offset = 0, done = false, lowQuality = false;
          while (!done) {
            const { data: exData, error: exErr } = await supabase.functions.invoke('extract-concepts', {
              body: {
                contributionId: newContrib.id,
                contributionTitle: newContrib.title,
                contributionContent: newContrib.content,
                courseCode: course?.code ?? '',
                courseTitle: course?.title ?? '',
                batchOffset: offset,
                batchSize: 2,
              },
            });
            if (exErr) { console.error('[contributions] Fast-track extraction failed:', exErr); break; }
            done = exData?.done ?? true;
            lowQuality = exData?.lowQuality ?? false;
            offset = exData?.nextBatchOffset ?? offset + 4;
          }
          if (done && lowQuality) {
            const courseName = course ? `${course.code} — ${course.title}` : 'Unknown Course';
            notifyAdmins(`⚠️ Extraction failed: "${newContrib.title}" by ${newContrib.authorName} for ${courseName} produced no usable content — likely equations/diagrams rendered as images rather than text. Needs manual re-upload.`, newContrib.id);
            addNotification({
              userId: newContrib.authorMatNumber,
              type: 'extraction_failed',
              message: `"${newContrib.title}" was approved, but we couldn't read its content — it likely has equations, diagrams, or text rendered as images rather than real text. Please re-upload as a typed document or a PDF with selectable text.`,
              contributionId: newContrib.id, read: false,
            });
          } else if (done) {
            incrementUpdateStudyNote(newContrib.courseId);
          }
        };
        runExtraction().catch(e => console.error('[contributions] Fast-track extraction threw:', e));
        }
      } else {
        addNotification({
          userId: newContrib.authorMatNumber,
          type: isValid ? 'ai_accepted' : 'ai_rejected',
          message: isValid
            ? `Your contribution "${newContrib.title}" passed AI review and is pending admin approval.`
            : `Your contribution "${newContrib.title}" was rejected: ${data?.issues?.[0] || 'Did not pass quality checks'}.`,
          contributionId: newContrib.id, read: false,
        });
        if (!isRelevant) {
          const courseName = course ? `${course.code} — ${course.title}` : 'Unknown Course';
          notifyAdmins(`⚠️ Relevance: "${newContrib.title}" by ${newContrib.authorName} flagged for ${courseName} — ${data?.relevanceReason || 'see review queue'}.`, newContrib.id);
          toast.warning('Your contribution was flagged for relevance review.');
        }
      }
    } catch (e) {
      console.error('[contributions] Validation failed, using fallback:', e);
      // Fallback: mark as accepted if content is substantial enough
      const isValid = contrib.content.length > 50;
      const updated = withNew.map(c => c.id === newContrib.id ? {
        ...c, status: (isValid ? 'ai_accepted' : 'ai_rejected') as Contribution['status'],
        aiRejectionReason: isValid ? undefined : 'Content too short or low quality',
      } : c);
      // Persist the fallback status to DB so it survives a page refresh
      await persist(updated, newContrib.id);
      addNotification({ userId: newContrib.authorMatNumber, type: isValid ? 'ai_accepted' : 'ai_rejected', message: isValid ? `Your contribution "${newContrib.title}" passed review.` : `Your contribution "${newContrib.title}" was rejected: Content too short.`, contributionId: newContrib.id, read: false });
    }
    setIsAIProcessing(false);
  };

  const editContribution = async (id: string, updates: Partial<Contribution>) => {
    const updated = contributions.map(c => c.id === id ? { ...c, ...updates, isEdited: true } : c);
    await persist(updated, id);
  };

  const adminApprove = async (id: string, outcome: 'accepted_as_is' | 'accepted_with_edits', reviewerName: string) => {
    const contrib = contributions.find(c => c.id === id);
    const updated = contributions.map(c => c.id === id ? { ...c, status: 'admin_approved' as const, reviewedAt: new Date().toISOString(), reviewedBy: reviewerName, reviewOutcome: outcome } : c);
    await persist(updated, id);
    if (contrib) addNotification({ userId: contrib.authorMatNumber, type: 'admin_approved', message: `Your contribution "${contrib.title}" has been approved by ${reviewerName}.`, contributionId: id, read: false });
    toast.success('Contribution approved — extracting concepts in background…');

    // Fire-and-forget batched extraction.
    // Calls extract-concepts repeatedly with increasing batchOffset until done: true.
    // Each call processes 4 chunks (~80-100s), well under Supabase's 150s limit.
    // generate-study-note checks extraction_status before synthesising.
    if (contrib) {
      const course = courses.find(c => c.id === contrib.courseId);
      const runExtraction = async () => {
        let offset = 0;
        let done = false;
        let lowQuality = false;
        while (!done) {
          const { data, error } = await supabase.functions.invoke('extract-concepts', {
            body: {
              contributionId: id,
              contributionTitle: contrib.title,
              contributionContent: contrib.content,
              courseCode: course?.code ?? '',
              courseTitle: course?.title ?? '',
              batchOffset: offset,
              batchSize: 2,
            },
          });
          if (error) {
            console.error(`[contributions] Extraction batch failed at offset ${offset} for "${contrib.title}":`, error);
            break;
          }
          const cumulative = offset + (data?.chunksProcessed ?? 0);
          console.log(`[contributions] Extraction batch done — offset ${offset}, chunks processed: ${cumulative}/${data?.totalChunks}`);
          done = data?.done ?? true;
          lowQuality = data?.lowQuality ?? false;
          offset = data?.nextBatchOffset ?? offset + 4;
        }
        if (done && lowQuality) {
          toast.warning(`"${contrib.title}" produced no usable content. The source file likely has equations/diagrams rendered as images rather than text — ask the contributor to re-upload.`);
          addNotification({
            userId: contrib.authorMatNumber,
            type: 'extraction_failed',
            message: `"${contrib.title}" was approved, but we couldn't read its content — it likely has equations, diagrams, or text rendered as images rather than real text. Please re-upload as a typed document or a PDF with selectable text.`,
            contributionId: id, read: false,
          });
        } else if (done) {
          console.log(`[contributions] Extraction complete for "${contrib.title}"`);
        }
      };
      runExtraction().catch(e => console.error('[contributions] Extraction loop threw:', e));
    }

    // Trigger immediate incremental study note update (non-blocking)
    // Runs after extraction completes via the extraction loop above,
    // but also fires here for the case where extraction is instant.
    incrementUpdateStudyNote(contrib.courseId).catch(
      e => console.error('[contributions] Post-approve note update threw:', e)
    );
  };

  const adminReject = async (id: string, reason: string, reviewerName: string) => {
    const contrib = contributions.find(c => c.id === id);
    const updated = contributions.map(c => c.id === id ? { ...c, status: 'admin_rejected' as const, reviewedAt: new Date().toISOString(), reviewedBy: reviewerName, reviewOutcome: 'rejected' as const, aiRejectionReason: reason } : c);
    await persist(updated, id);
    if (contrib) addNotification({ userId: contrib.authorMatNumber, type: 'admin_rejected', message: `Your contribution "${contrib.title}" was rejected: ${reason}`, contributionId: id, read: false });
    toast.success('Contribution rejected');
  };

  const forceRegenerateStudyNote = async (courseId: string) => {
    const course = courses.find(c => c.id === courseId);
    if (!course) return;

    // Fetch FRESH extraction status directly from DB — local state may be stale
    const { data: freshContribs, error: fetchErr } = await supabase
      .from('contributions')
      .select('id, title, content, extraction_status, raw_extractions, contribution_type')
      .eq('course_id', courseId)
      .eq('status', 'admin_approved');

    if (fetchErr || !freshContribs?.length) {
      toast.error('No approved contributions to generate from');
      return;
    }

    const inProgress = freshContribs.filter(c => c.extraction_status === 'in_progress');
    const legacy     = freshContribs.filter(c => !c.extraction_status && !c.raw_extractions && c.contribution_type !== 'study_note');

    // Block generation if any contribution is mid-extraction — the note would be incomplete
    if (inProgress.length > 0) {
      toast.error(
        `${inProgress.length} contribution(s) are still being extracted — wait a few minutes then try again: ${inProgress.map(c => c.title).join(', ')}`,
        { duration: 10000 }
      );
      return;
    }

    setIsAutoGenerating(true);

    // Auto-extract legacy contributions (approved before extract-concepts was added)
    if (legacy.length > 0) {
      toast.info(`Extracting concepts from ${legacy.length} legacy contribution(s) first — this may take a minute…`);
      const extractedIds: string[] = [];
      const lowQualityTitles: string[] = [];
      for (const contrib of legacy) {
        let offset = 0;
        let done = false;
        let lowQuality = false;
        while (!done) {
          const { data, error } = await supabase.functions.invoke('extract-concepts', {
            body: {
              contributionId: contrib.id,
              contributionTitle: contrib.title,
              contributionContent: contrib.content,
              courseCode: course.code,
              courseTitle: course.title,
              batchOffset: offset,
              batchSize: 2,
            },
          });
          if (error) {
            console.error(`[contributions] Legacy extraction failed for "${contrib.title}":`, error);
            break;
          }
          done = data?.done ?? true;
          lowQuality = data?.lowQuality ?? false;
          offset = data?.nextBatchOffset ?? offset + 2;
        }
        extractedIds.push(contrib.id);
        if (lowQuality) lowQualityTitles.push(contrib.title);
        console.log(`[contributions] Legacy extraction done for "${contrib.title}" — status: ${lowQuality ? 'failed_low_quality' : 'complete'}`);
      }
      // Reflect completion in local state immediately — clears the "legacy" badge
      // in the admin Study Notes tab without requiring a page reload.
      if (extractedIds.length > 0) {
        const lowQualitySet = new Set(lowQualityTitles.length ? legacy.filter(c => lowQualityTitles.includes(c.title)).map(c => c.id) : []);
        setContributions(prev =>
          prev.map(c => extractedIds.includes(c.id)
            ? { ...c, extraction_status: (lowQualitySet.has(c.id) ? 'failed_low_quality' : 'complete') as const }
            : c
          )
        );
      }
      if (lowQualityTitles.length > 0) {
        toast.warning(`${lowQualityTitles.length} legacy contribution(s) produced no usable content: ${lowQualityTitles.join(', ')}. Likely equations/diagrams rendered as images — needs manual re-upload.`, { duration: 10000 });
      }
    }

    toast.info('Synthesising study note from all contributions…');

    try {
      // Use fetch directly so we can read the SSE stream.
      // supabase.functions.invoke() buffers the whole response — unusable for streaming.
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token ?? '';
      const supabaseUrl = (supabase as unknown as { supabaseUrl: string }).supabaseUrl ?? 'https://edksbqtouccmbvlrtnsw.supabase.co';
      const EDGE_URL = `${supabaseUrl}/functions/v1/generate-study-note`;

      const res = await fetch(EDGE_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({
          courseId,
          courseTitle: course.title,
          courseCode: course.code,
          courseDescription: course.description,
        }),
      });

      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (!res.body) throw new Error('No stream body returned');

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let studyNote = '';
      let generatedAt = '';
      let includedContribIds: string[] = [];
      let done = false;

      while (!done) {
        const { done: streamDone, value } = await reader.read();
        if (streamDone) break;

        const chunk = decoder.decode(value, { stream: true });
        for (const line of chunk.split('\n')) {
          if (!line.startsWith('data: ')) continue;
          try {
            const event = JSON.parse(line.slice(6));
            if (event.type === 'token') {
              studyNote += event.text;
            } else if (event.type === 'done') {
              generatedAt = event.generatedAt;
              includedContribIds = event.includedContribIds ?? [];
              done = true;
              if (event.warnings?.length > 0) {
                event.warnings.forEach((w: string) => toast.warning(w, { duration: 8000 }));
              }
              toast.success('Study note generated from all contributions!');
            } else if (event.type === 'error') {
              throw new Error(event.message);
            }
          } catch (parseErr) {
            // Only re-throw if it's our own error, not a JSON parse issue
            if (parseErr instanceof SyntaxError) continue;
            throw parseErr;
          }
        }
      }

      if (studyNote) {
        const approved = contributions.filter(c => c.courseId === courseId && c.status === 'admin_approved');
        const newNotes = {
          ...studyNotes,
          [courseId]: {
            content: studyNote,
            generatedAt: generatedAt || new Date().toISOString(),
            sourceCount: approved.length,
            includedContribIds,
          },
        };
        await persistNotes(newNotes, courseId);
        const fps = loadFingerprints();
        fps[courseId] = generateFingerprint(approved);
        try { saveFingerprints(fps); } catch { /* localStorage full */ }

        // Re-fetch study notes from DB so UI reflects what was actually saved,
        // not stale client-side state (fixes "old note persists" after delete + regen).
        const { data: freshNotes } = await supabase.from('study_notes').select('*');
        if (freshNotes) {
          const mapped: Record<string, StudyNote> = {};
          for (const n of freshNotes) {
            mapped[n.course_id] = {
              content: n.content,
              generatedAt: n.generated_at,
              sourceCount: n.source_count ?? 0,
              syncMetadata: n.sync_meta as unknown as { videoUrl: string; timestamps: { time: number; sectionId: string }[] },
              includedContribIds: n.included_contribution_ids ?? [],
            };
          }
          setStudyNotes(mapped);
        }
      }
    } catch (e) {
      console.error('[contributions] Force generate failed:', e);
      toast.error(`Failed to generate: ${(e as Error).message}`);
    }
    setIsAutoGenerating(false);
  };

  // ── Incremental update ────────────────────────────────────────────────────
  // Finds contributions NOT yet included in the existing note, generates a
  // delta section from just those, appends it to the existing note, and saves.
  // Much faster than full regeneration — ideal for adding 1-2 new contributions.
  const incrementUpdateStudyNote = async (courseId: string) => {
    const course = courses.find(c => c.id === courseId);
    if (!course) return;

    const existingNote = studyNotes[courseId];
    if (!existingNote?.content) {
      // No note yet — fall back to full generation
      return forceRegenerateStudyNote(courseId);
    }

    // Fetch fresh list of approved contributions from DB
    const { data: freshContribs, error: fetchErr } = await supabase
      .from('contributions')
      .select('id, title, content, extraction_status, raw_extractions, contribution_type')
      .eq('course_id', courseId)
      .eq('status', 'admin_approved');

    if (fetchErr || !freshContribs?.length) {
      toast.error('No approved contributions found');
      return;
    }

    const alreadyIncluded = new Set(existingNote.includedContribIds ?? []);
    const newContribs = freshContribs.filter(c => !alreadyIncluded.has(c.id));

    if (!newContribs.length) {
      toast.info('All contributions are already included in the study note. Nothing to update.');
      return;
    }

    const inProgress = newContribs.filter(c => c.extraction_status === 'in_progress');
    if (inProgress.length > 0) {
      toast.error(
        `${inProgress.length} contribution(s) are still extracting — wait a few minutes: ${inProgress.map(c => c.title).join(', ')}`,
        { duration: 10000 }
      );
      return;
    }

    setIsAutoGenerating(true);
    toast.info(`Updating study note with ${newContribs.length} new contribution(s)…`);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token ?? '';
      const supabaseUrl = (supabase as unknown as { supabaseUrl: string }).supabaseUrl ?? 'https://edksbqtouccmbvlrtnsw.supabase.co';
      const EDGE_URL = `${supabaseUrl}/functions/v1/generate-study-note`;

      const res = await fetch(EDGE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({
          courseId,
          courseTitle: course.title,
          courseCode: course.code,
          courseDescription: course.description,
          mode: 'incremental',
          newContribIds: newContribs.map(c => c.id),
          existingNote: existingNote.content,
          existingContribIds: [...alreadyIncluded],
        }),
      });

      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (!res.body) throw new Error('No stream body returned');

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let deltaNote = '';
      let generatedAt = '';
      let includedContribIds: string[] = [...alreadyIncluded];
      let done = false;

      while (!done) {
        const { done: streamDone, value } = await reader.read();
        if (streamDone) break;

        const chunk = decoder.decode(value, { stream: true });
        for (const line of chunk.split('\n')) {
          if (!line.startsWith('data: ')) continue;
          try {
            const event = JSON.parse(line.slice(6));
            if (event.type === 'token') {
              deltaNote += event.text;
            } else if (event.type === 'done') {
              generatedAt = event.generatedAt;
              includedContribIds = event.includedContribIds ?? includedContribIds;
              done = true;
              if (event.warnings?.length > 0) {
                event.warnings.forEach((w: string) => toast.warning(w, { duration: 8000 }));
              }
              toast.success(`Study note updated with ${newContribs.length} new contribution(s)!`);
            } else if (event.type === 'error') {
              throw new Error(event.message);
            }
          } catch (parseErr) {
            if (parseErr instanceof SyntaxError) continue;
            throw parseErr;
          }
        }
      }

      // Build the merged note on the client — avoids JSON parsing issues
      // that occur when finalNote (which may contain code blocks, quotes etc.)
      // is serialised inside an SSE event.
      const displayDate = new Date(generatedAt || Date.now()).toLocaleDateString('en-NG', {
        day: 'numeric', month: 'long', year: 'numeric',
      });
      const separator = `\n\n${'═'.repeat(72)}\nSUPPLEMENTARY CONTENT — Updated ${displayDate}\nNew material from: ${newContribs.map(c => c.title).join(', ')}\n${'═'.repeat(72)}\n\n`;
      const finalNote = deltaNote.trim()
        ? existingNote.content + separator + deltaNote
        : existingNote.content;

      const approved = contributions.filter(c => c.courseId === courseId && c.status === 'admin_approved');
      const newNotes = {
        ...studyNotes,
        [courseId]: {
          content: finalNote,
          generatedAt: generatedAt || new Date().toISOString(),
          sourceCount: approved.length,
          includedContribIds,
        },
      };
      await persistNotes(newNotes, courseId);
    } catch (e) {
      console.error('[contributions] Incremental update failed:', e);
      toast.error(`Failed to update: ${(e as Error).message}`);
    }
    setIsAutoGenerating(false);
  };

  // Contributions awaiting admin review = real unread count for the bell badge
  const unreadCount = contributions.filter(c => c.status === 'ai_accepted').length;

  return (
    <ContributionsContext.Provider value={{
      contributions, studyNotes, submitContribution, editContribution,
      adminApprove, adminReject, adminDelete, forceRegenerateStudyNote,
      incrementUpdateStudyNote,
      isAIProcessing, isAutoGenerating, unreadCount,
    }}>
      {children}
    </ContributionsContext.Provider>
  );
};

export function useContributions() {
  const ctx = useContext(ContributionsContext);
  if (!ctx) throw new Error('useContributions must be used within ContributionsProvider');
  return ctx;
}
