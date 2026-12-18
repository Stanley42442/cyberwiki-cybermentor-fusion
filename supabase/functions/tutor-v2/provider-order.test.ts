import { tutorProviderOrder } from './provider-order.ts';

Deno.test('Gemini is the default tutor provider', () => {
  const order = tutorProviderOrder(undefined);
  if (order.join(',') !== 'gemini,groq') throw new Error(`Unexpected order: ${order}`);
});

Deno.test('TUTOR_PRIMARY=groq explicitly reverses provider order', () => {
  const order = tutorProviderOrder('groq');
  if (order.join(',') !== 'groq,gemini') throw new Error(`Unexpected order: ${order}`);
});

Deno.test('unknown provider values safely retain Gemini as primary', () => {
  const order = tutorProviderOrder('unknown');
  if (order.join(',') !== 'gemini,groq') throw new Error(`Unexpected order: ${order}`);
});
