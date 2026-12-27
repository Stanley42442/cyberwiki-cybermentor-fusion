import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { StudentMemoryData, StudentMemoryPatch } from "./studentMemoryCore";
export * from "./studentMemoryCore";
export function studentMemoryRequestUserId(aiV2Enabled: boolean, userId: string | undefined): string | undefined {\n  return aiV2Enabled ? userId : undefined;\n}\nexport function useStudentMemory(userId: string | undefined) {
  const [data, setData] = useState<StudentMemoryData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    if (!userId) { setData(null); return null; }
    setLoading(true); setError(null);
    try {
      const { data: result, error: invokeError } = await supabase.functions.invoke("memory-profile", { method: "GET" });
      if (invokeError) throw invokeError;
      const profile = result?.profile as StudentMemoryData;
      setData(profile); return profile;
    } catch (cause) {
      setError((cause as Error).message || "Could not load your learning notes."); return null;
    } finally { setLoading(false); }
  }, [userId]);
  useEffect(() => { void refresh(); }, [refresh]);
  const update = useCallback(async (patch: StudentMemoryPatch) => {
    const { data: result, error: invokeError } = await supabase.functions.invoke("memory-profile", { method: "PATCH", body: patch });
    if (invokeError) throw invokeError;
    const profile = result?.profile as StudentMemoryData;
    setData(profile); return profile;
  }, []);
  return { data, loading, error, refresh, update };
}
export async function queueStudentMemoryUpdate(args: { courseId: string; chatKey: string; studentTurnCount: number; messages: Array<{ role: string; content: string }>; force?: boolean }): Promise<void> {
  try {
    await supabase.functions.invoke("memory-update", { body: {
      course_id: args.courseId, chat_key: args.chatKey, student_turn_count: args.studentTurnCount, force: !!args.force,
      messages: args.messages.slice(-12).map(message => ({ role: message.role === "assistant" ? "assistant" : "user", content: String(message.content ?? "").slice(0, 600) })),
    } });
  } catch { /* Fire-and-forget: profile enhancement never blocks a tutor turn. */ }
}
