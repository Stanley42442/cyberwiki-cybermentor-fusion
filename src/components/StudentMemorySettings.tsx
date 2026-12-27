import { useMemo, useState } from "react";
import { toast } from "sonner";
import { useCourses } from "@/lib/courses-context";
import { useStudentMemory, validateStudentMemoryText, type StudentMemoryData } from "@/lib/studentMemory";
const GLOBAL = [["teaching_style", "Teaching style"], ["examples", "Examples"], ["pace", "Pace"]] as const;
const COURSE = [["strengths", "Strengths"], ["weak_areas", "Areas to work on"], ["goals", "Learning goals"]] as const;
export default function StudentMemorySettings({ userId }: { userId: string }) {
  const { allCourses } = useCourses();
  const { data, loading, error, update } = useStudentMemory(userId);
  const [scope, setScope] = useState("global"), [section, setSection] = useState("teaching_style"), [entry, setEntry] = useState(""), [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<{ scope: string; section: string; text: string } | null>(null);
  const options = scope === "global" ? GLOBAL : COURSE;
  const courses = useMemo(() => allCourses.slice().sort((a, b) => a.code.localeCompare(b.code)), [allCourses]);
  const profile = data as StudentMemoryData | null;
  const remove = async (targetScope: string, targetSection: string, text: string) => {
    setSaving(true); try { await update({ remove: [{ scope: targetScope, section: targetSection, text }] }); }
    catch (cause) { toast.error((cause as Error).message || "Could not remove this entry."); } finally { setSaving(false); }
  };
  const add = async (event: React.FormEvent) => {
    event.preventDefault(); if (!entry.trim()) return;
    const validated = validateStudentMemoryText(entry);
    if (!validated) { toast.error("Use a learning-related note of up to 60 characters. Contact details and URLs are not allowed."); return; }
    setSaving(true);
    try {
      if (editing) await update({ remove: [editing], add: [{ scope, section, text: validated }] });
      else await update({ add: [{ scope, section, text: validated }] });
      setEntry(""); setEditing(null); toast.success(editing ? "Learning note updated." : "Learning note saved.");
    }
    catch (cause) { toast.error((cause as Error).message || "Use a short learning-related note of up to 60 characters."); } finally { setSaving(false); }
  };
  const clear = async () => {
    if (!window.confirm("Clear every learning note the tutor has saved about you?")) return;
    setSaving(true); try { await update({ clear: true }); setEditing(null); setEntry(""); toast.success("Learning notes cleared."); }
    catch (cause) { toast.error((cause as Error).message || "Could not clear learning notes."); } finally { setSaving(false); }
  };
  return <section className="card-cyber p-6 mb-6">
    <div className="flex flex-wrap items-start justify-between gap-3"><div>
      <h2 className="text-lg font-bold text-foreground mb-1">What I know about you</h2>
      <p className="text-sm text-muted-foreground">Learning notes help the tutor adjust how it explains things. You can edit or clear every note here.</p>
    </div><button type="button" onClick={clear} disabled={saving || loading || !profile} className="rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground hover:text-destructive disabled:opacity-40">Clear all</button></div>
    {loading && <p className="mt-4 text-sm text-muted-foreground">Loading your learning notes…</p>}
    {error && <p className="mt-4 text-sm text-destructive">{error}</p>}
    {profile && <div className="mt-4 space-y-4">
      <div><h3 className="text-sm font-semibold mb-2">General learning preferences</h3>
        {GLOBAL.map(([key, label]) => profile.global[key].length ? <div key={key} className="mb-2"><p className="text-xs text-muted-foreground">{label}</p><ul className="space-y-1">{profile.global[key].map(value => <li key={value} className="flex items-center justify-between gap-2 text-sm"><span>{value}</span><div className="flex gap-3"><button type="button" disabled={saving} onClick={() => { setScope("global"); setSection(key); setEntry(value); setEditing({ scope: "global", section: key, text: value }); }} className="text-xs text-primary hover:underline">Edit</button><button type="button" disabled={saving} onClick={() => remove("global", key, value)} className="text-xs text-destructive hover:underline">Delete</button></div></li>)}</ul></div> : null)}
      </div>
      {Object.entries(profile.courses).map(([courseId, values]) => { const course = courses.find(item => item.id === courseId); return <div key={courseId} className="border-t border-border pt-3">
        <h3 className="text-sm font-semibold mb-2">{course ? `${course.code} — ${course.title}` : "Course learning notes"}</h3>
        {COURSE.map(([key, label]) => values[key].length ? <div key={key} className="mb-2"><p className="text-xs text-muted-foreground">{label}</p><ul className="space-y-1">{values[key].map(value => <li key={value} className="flex items-center justify-between gap-2 text-sm"><span>{value}</span><div className="flex gap-3"><button type="button" disabled={saving} onClick={() => { setScope(courseId); setSection(key); setEntry(value); setEditing({ scope: courseId, section: key, text: value }); }} className="text-xs text-primary hover:underline">Edit</button><button type="button" disabled={saving} onClick={() => remove(courseId, key, value)} className="text-xs text-destructive hover:underline">Delete</button></div></li>)}</ul></div> : null)}
      </div>; })}
    </div>}
    <form onSubmit={add} className="mt-5 border-t border-border pt-4 space-y-2"><h3 className="text-sm font-semibold">{editing ? "Edit learning note" : "Add a learning note"}</h3>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <select value={scope} onChange={event => { const next = event.target.value; setScope(next); setSection(next === "global" ? "teaching_style" : "strengths"); }} className="rounded-lg border border-border bg-background px-3 py-2 text-sm">
          <option value="global">General preferences</option>{courses.map(course => <option key={course.id} value={course.id}>{course.code} — {course.title}</option>)}
        </select>
        <select value={section} onChange={event => setSection(event.target.value)} className="rounded-lg border border-border bg-background px-3 py-2 text-sm">{options.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
        <input value={entry} onChange={event => setEntry(event.target.value)} maxLength={60} placeholder="Short learning-related note" className="rounded-lg border border-border bg-background px-3 py-2 text-sm" />
      </div><button type="submit" disabled={saving || !entry.trim()} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-40">{saving ? "Saving…" : editing ? "Save changes" : "Add note"}</button>
    </form>
  </section>;
}
