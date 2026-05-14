/**
 * Maps raw Supabase / network errors to clear, student-friendly messages.
 * Import `friendlyError(err)` anywhere you catch errors before showing a toast.
 */

const ERROR_MAP: [test: RegExp, message: string][] = [
  // Auth
  [/email not confirmed/i,           'Please verify your email first. Check your inbox for the confirmation link.'],
  [/invalid login credentials/i,     'Incorrect matriculation number or password. Please try again.'],
  [/user already registered/i,       'An account with this email already exists. Try signing in instead.'],
  [/signup.*disabled/i,              'Signups are temporarily disabled. Please try again later.'],
  [/password.*too short/i,           'Your password is too short. It must be at least 6 characters.'],
  [/password.*too weak/i,            'Your password is too weak. Try adding numbers or symbols.'],
  [/rate limit/i,                    'Too many attempts. Please wait a minute and try again.'],
  [/email rate limit/i,              'Too many emails sent. Please wait a few minutes before trying again.'],
  [/over_email_send_rate_limit/i,    'Too many emails sent. Please wait a few minutes before trying again.'],

  // Network
  [/failed to fetch/i,               'Network error — check your internet connection and try again.'],
  [/network ?error/i,                'Network error — check your internet connection and try again.'],
  [/timeout|timed? ?out/i,           'The request timed out. Please check your connection and try again.'],
  [/load failed/i,                   'Could not reach the server. Please check your connection.'],

  // Storage
  [/payload too large/i,             'That file is too large. Please use a smaller file (max 2 MB).'],
  [/mime type/i,                     'Unsupported file type. Please use JPEG, PNG, WebP, or PDF.'],
  [/bucket not found/i,              'File storage is not available right now. Please try again later.'],

  // Database / RLS
  [/row-level security/i,            'You don\'t have permission to do that. Please contact an admin.'],
  [/permission denied/i,             'You don\'t have permission to do that. Please contact an admin.'],
  [/violates.*constraint/i,          'That information conflicts with an existing record. Please check your input.'],
  [/duplicate key/i,                 'That record already exists.'],

  // Fallback for Supabase 500s
  [/internal server error/i,         'Something went wrong on our end. Please try again in a moment.'],
];

/**
 * Convert a raw error into a user-friendly message.
 * Pass in an Error object, a string, or anything with a `.message` property.
 */
export function friendlyError(err: unknown): string {
  const raw =
    typeof err === 'string' ? err
    : err instanceof Error ? err.message
    : (err as any)?.message ?? String(err);

  for (const [pattern, friendly] of ERROR_MAP) {
    if (pattern.test(raw)) return friendly;
  }

  // If nothing matched, clean up the raw message slightly
  // Remove "AuthApiError:" or similar prefixes
  const cleaned = raw.replace(/^[A-Z][a-zA-Z]*Error:\s*/i, '').trim();
  return cleaned || 'Something went wrong. Please try again.';
}
