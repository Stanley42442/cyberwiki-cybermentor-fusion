import { buildTutorCore } from "../core";
import { buildGradeRules } from "../../../../../supabase/functions/_shared/grade-rules";
export { buildGradeRules };

export function buildSectionGradeInstruction(): string {
  return [buildTutorCore(), buildGradeRules()].join("\n\n");
}
