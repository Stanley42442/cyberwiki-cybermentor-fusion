// src/lib/font-size.ts
//
// Global font-size preference.
//
// How it works:
//   • The browser default is 16px. We change document.documentElement.style.fontSize
//     which overrides that default. Because Tailwind's entire type scale uses rem
//     (rem = relative to the root font size), every text element on every page
//     scales proportionally — no per-component changes needed.
//
//   • The preference is saved to localStorage so it persists across sessions.
//
//   • This module auto-applies the saved preference the moment it is first
//     imported (synchronous side-effect at module load time). App.tsx imports
//     it once, which means the font size is set before the first React render,
//     so there is never a visible flash of unsized text.

export const FONT_SIZES = [
  { key: 'default', label: 'Default', px: 16, description: 'Standard text size' },
  { key: 'large',   label: 'Large',   px: 18, description: 'Slightly larger'    },
  { key: 'larger',  label: 'Larger',  px: 20, description: 'Comfortable reading' },
  { key: 'largest', label: 'Largest', px: 22, description: 'Maximum size'       },
] as const;

export type FontSizeKey = typeof FONT_SIZES[number]['key'];

const LS_KEY = 'cwiki-font-size';

/** Read the saved preference from localStorage, falling back to 'default'. */
export function getSavedFontSize(): FontSizeKey {
  try {
    const saved = localStorage.getItem(LS_KEY);
    if (saved && FONT_SIZES.some(f => f.key === saved)) return saved as FontSizeKey;
  } catch {
    // localStorage unavailable (private browsing, etc.)
  }
  return 'default';
}

/** Apply a font size immediately and persist it. */
export function applyFontSize(key: FontSizeKey): void {
  const size = FONT_SIZES.find(f => f.key === key);
  if (!size) return;
  if (key === 'default') {
    // Remove inline override so the browser/CSS default takes over cleanly
    document.documentElement.style.removeProperty('font-size');
  } else {
    document.documentElement.style.fontSize = `${size.px}px`;
  }
  try {
    localStorage.setItem(LS_KEY, key);
  } catch {
    // ignore
  }
}

// ── Auto-apply on module load ─────────────────────────────────────────────
// This runs synchronously when App.tsx first imports this module — before
// React mounts — so there is no layout shift or flash.
if (typeof window !== 'undefined') {
  applyFontSize(getSavedFontSize());
}
