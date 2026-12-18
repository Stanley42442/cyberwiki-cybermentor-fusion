// Provider order is shared by streaming and JSON requests.
export type TutorProvider = 'gemini' | 'groq';
export function tutorProviderOrder(configured?: string | null): TutorProvider[] {
  return configured?.trim().toLowerCase() === 'groq' ? ['groq', 'gemini'] : ['gemini', 'groq'];
}
