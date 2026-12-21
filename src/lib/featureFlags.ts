// v2 fast-AI flag. OFF unless VITE_AI_V2=true (set only on the Vercel Preview environment).
// Live (Production) never sets it, so the old tutor path is what ships.
export const AI_V2 = import.meta.env.VITE_AI_V2 === 'true';
