// Tutor models in the order they are tried. Gemini 3.5 rejects thinkingBudget: 0
// and takes a thinking level instead.
export const TUTOR_MODELS = ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite'] as const;

type Payload = { generationConfig: { thinkingConfig?: { thinkingBudget?: number } } & Record<string, unknown> };

export function forModel<T extends Payload>(model: string, payload: T) {
  if (!model.startsWith('gemini-3.5')) return payload;
  const thinkingLevel = payload.generationConfig.thinkingConfig?.thinkingBudget ? 'low' : 'minimal';
  return { ...payload, generationConfig: { ...payload.generationConfig, thinkingConfig: { thinkingLevel } } };
}
