// src/lib/note-parser.ts
// Shared heading extraction used by MarkdownRenderer (for IDs) and StudyNoteTOC (for nav items).
// Both must agree on the slug produced for a given heading, so keep them in sync here.

// ── Patterns ─────────────────────────────────────────────────────────────────
const CHAPTER_LINE   = /^(?:#{1,2}\s+)?(CHAPTER\s+[\dIVXivx]+[^\n]*)/i;
const SECTION_LINE   = /^(?:#{1,3}\s+)?(\d+)\.\s+([A-Z][^\n]{3,120})$/;
const SUBCHAPTER_MD  = /^#{1,3}\s+(\d+\.\d+\s+[^\n]*)/;
const SUBCHAPTER_PLAIN = /^(\d+\.\d+\s+[A-Z][^\n]{2,138})$/;
const ALLCAPS_LINE   = /^([A-Z][A-Z0-9]{2,}\s[A-Z0-9\s\(\)\-\:\/]{5,97})$/;

export type HeadingKind = 'chapter' | 'subchapter';

export interface TocItem {
  id: string;
  label: string;
  kind: HeadingKind;
}

/** Stable slug: lowercase, ASCII alphanum + hyphens only, max 80 chars */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
}

/** Parse a raw markdown string and return ordered TOC items with stable IDs. */
export function parseTocItems(content: string): TocItem[] {
  const items: TocItem[] = [];
  const seen = new Map<string, number>(); // deduplicate identical slugs

  const makeId = (raw: string): string => {
    let slug = slugify(raw);
    const count = seen.get(slug) ?? 0;
    seen.set(slug, count + 1);
    return count === 0 ? slug : `${slug}-${count}`;
  };

  for (const line of content.split('\n')) {
    const chM  = line.match(CHAPTER_LINE);
    const secM = line.match(SECTION_LINE);
    const subMD = line.match(SUBCHAPTER_MD);
    const subTx = line.match(SUBCHAPTER_PLAIN);
    const capM  = line.match(ALLCAPS_LINE);
    const subM  = subMD || subTx;

    if (chM) {
      const text = chM[1].trim().toUpperCase();
      items.push({ id: makeId(text), label: text, kind: 'chapter' });
    } else if (secM) {
      const text = `${secM[1]}. ${secM[2].trim()}`;
      items.push({ id: makeId(text), label: text, kind: 'chapter' });
    } else if (subM) {
      const body = (subMD ? subMD[1] : subTx![1]).trim();
      const numMatch = body.match(/^(\d+\.\d+)\s*(.*)/);
      const text = (numMatch ? `${numMatch[1]} ${numMatch[2]}` : body).trim().toUpperCase();
      items.push({ id: makeId(text), label: text, kind: 'subchapter' });
    } else if (capM) {
      const text = capM[1].trim().toUpperCase();
      items.push({ id: makeId(text), label: text, kind: 'subchapter' });
    }
  }

  return items;
}
