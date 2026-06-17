// src/lib/extract-document-text.ts
// Browser-side text extraction — fully self-hosted, no CDN calls.
//
// Extracts the FULL document text with formatting preserved where possible.
//
// PDF  — pdfjs-dist (npm). Worker served from same Vercel deployment.
// DOCX — mammoth (npm). Uses convertToHtml to preserve tables and structure,
//        then converts the HTML to clean plain text with markdown-style tables
//        so that study_note contributions match the original document as closely
//        as possible.
//
// The safety cap (500,000 chars) only exists to prevent tab memory exhaustion
// on truly enormous files. No student contribution will hit it.
//
// QUALITY DETECTION: documents authored in Google Docs (including Gemini's
// doc-writing tool) often render equations, diagrams, or whole sections as
// embedded images rather than real selectable text. mammoth/pdfjs can only
// extract real text — embedded pictures are invisible to them. A document
// like that produces a near-empty extraction, which the AI pipeline then
// has nothing real to work with, and tends to hallucinate a confused
// response instead of failing cleanly. We detect that pattern here and
// surface a warning so it gets caught before submission, not after.

import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import mammoth from 'mammoth';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const SAFETY_CAP = 500_000;

export interface ExtractionResult {
  text: string | null;
  /** Set when the extraction strongly suggests real content was rendered as
   *  images rather than text. Callers should treat this as a hard stop, not
   *  a soft hint — content the AI can't read produces garbage either way. */
  warning?: string;
}

/**
 * Extract the full plain text from a PDF or DOCX File object.
 * Returns { text: null } on failure — caller falls back to the user-typed summary.
 */
export async function extractTextFromFile(file: File): Promise<ExtractionResult> {
  const ext = file.name.split('.').pop()?.toLowerCase();
  try {
    if (ext === 'pdf') return await extractPdf(file);
    if (ext === 'docx' || ext === 'doc') return await extractDocx(file);
    if (ext === 'txt') return { text: await extractTxt(file) };
    return { text: null };
  } catch (e) {
    console.warn('[extract-document-text] extraction failed:', e);
    return { text: null };
  }
}

// ── PDF ───────────────────────────────────────────────────────────────────────
async function extractPdf(file: File): Promise<ExtractionResult> {
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) }).promise;

  const totalPages = pdf.numPages;
  const parts: string[] = [];
  let charsExtracted = 0;

  for (let i = 1; i <= totalPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const text = (content.items as Array<{ str: string }>)
      .map(item => item.str)
      .join(' ')
      .replace(/\s{3,}/g, '\n\n')
      .trim();
    if (text) { parts.push(text); charsExtracted += text.length; }

    if (parts.join('\n\n').length >= SAFETY_CAP) {
      parts.push(`\n[Safety cap reached — extracted ${i} of ${totalPages} pages]`);
      break;
    }
  }

  const text = parts.join('\n\n').trim();
  const avgCharsPerPage = totalPages > 0 ? charsExtracted / totalPages : 0;

  // A normal page of real notes runs well over a thousand characters of text.
  // Multi-page PDFs averaging under ~180 chars/page are almost always math,
  // diagrams, or whole paragraphs rendered as images rather than selectable
  // text — common when a document is exported from Google Docs or written
  // by Gemini's doc tool, which can fall back to inserting pictures for
  // equations and complex layout instead of real characters.
  let warning: string | undefined;
  if (totalPages >= 2 && avgCharsPerPage < 180) {
    warning = `This PDF only has about ${Math.round(avgCharsPerPage)} characters of real readable text per page across ${totalPages} pages. That usually means equations, diagrams, or whole sections were rendered as images rather than selectable text — common with documents exported from Google Docs or written by Gemini. The AI can't read pixels, so it would likely produce a garbled or meaningless study note from this file. Try re-exporting the source document with equations written as plain text/Unicode rather than inserted pictures, or paste the content directly into the summary box below instead.`;
  }

  return { text, warning };
}

// ── TXT ───────────────────────────────────────────────────────────────────────
async function extractTxt(file: File): Promise<string> {
  const text = await file.text();
  const trimmed = text.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return trimmed.length > SAFETY_CAP ? trimmed.slice(0, SAFETY_CAP) + '\n[Safety cap reached]' : trimmed;
}

// ── DOCX ──────────────────────────────────────────────────────────────────────
// Uses convertToHtml (not extractRawText) so that tables, headings, bold text,
// and code-like content are preserved in the HTML, which we then convert to
// a clean plain-text representation that matches the original document's
// structure rather than just dumping all the words in order.
async function extractDocx(file: File): Promise<ExtractionResult> {
  const arrayBuffer = await file.arrayBuffer();

  // mammoth.convertToHtml preserves structure (tables, headings, lists)
  const result = await mammoth.convertToHtml({ arrayBuffer });
  const html = result.value;

  // mammoth turns embedded pictures into <img> tags with no text content,
  // and htmlToPlainText() below has no case for "img" so they're silently
  // dropped. Count them here, before that happens, so we have a signal.
  const imageCount = (html.match(/<img\b/gi) ?? []).length;

  const text = htmlToPlainText(html).trim();
  const capped = text.length > SAFETY_CAP ? text.slice(0, SAFETY_CAP) + '\n[Safety cap reached]' : text;

  // Several embedded images alongside very little real text is almost
  // always a document where equations, diagrams, or whole sections were
  // inserted as pictures instead of text — common with Google Docs/Gemini
  // exports. The AI pipeline can't read pixels.
  let warning: string | undefined;
  if (imageCount >= 3 && capped.length < 2000) {
    warning = `This document has ${imageCount} embedded images and only ${capped.length} characters of real extractable text. That usually means equations, diagrams, or whole sections were inserted as pictures rather than text — common with documents exported from Google Docs or written by Gemini. The AI can't read pixels, so it would likely produce a garbled or meaningless study note from this file. Try re-exporting the source document with equations written as plain text/Unicode rather than inserted pictures, or paste the content directly into the summary box below instead.`;
  }

  return { text: capped, warning };
}

// ── HTML → Plain text converter ───────────────────────────────────────────────
// Converts mammoth HTML to clean plain text, preserving:
//   - Table structure as pipe-delimited rows (Dimension | Col1 | Col2)
//   - Headings as UPPERCASE lines (matching the study note format)
//   - Ordered/unordered lists with proper indent
//   - Paragraphs separated by blank lines
//   - Bold terms kept as-is (no markdown ** symbols)
function htmlToPlainText(html: string): string {
  // We parse the HTML manually using a series of transformations.
  // DOMParser is available in browser context.
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');

  function processNode(node: Node, depth = 0): string {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.textContent ?? '';
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    const children = Array.from(el.childNodes);

    // ── Tables ─────────────────────────────────────────────────────────────
    if (tag === 'table') {
      const rows: string[][] = [];
      el.querySelectorAll('tr').forEach(tr => {
        const cells = Array.from(tr.querySelectorAll('td, th')).map(td =>
          td.textContent?.replace(/\s+/g, ' ').trim() ?? ''
        );
        if (cells.length) rows.push(cells);
      });

      if (!rows.length) return '';

      // Compute column widths for alignment
      const colCount = Math.max(...rows.map(r => r.length));
      const widths: number[] = Array(colCount).fill(0);
      rows.forEach(row => {
        row.forEach((cell, i) => { widths[i] = Math.max(widths[i] ?? 0, cell.length); });
      });

      const formatRow = (row: string[]) =>
        '| ' + row.map((cell, i) => cell.padEnd(widths[i] ?? 0)).join(' | ') + ' |';

      const headerSep = '| ' + widths.map(w => '-'.repeat(w)).join(' | ') + ' |';

      const lines: string[] = [];
      lines.push(formatRow(rows[0]));
      lines.push(headerSep);
      rows.slice(1).forEach(row => lines.push(formatRow(row)));
      return '\n' + lines.join('\n') + '\n';
    }

    if (tag === 'tr' || tag === 'td' || tag === 'th') return ''; // handled by table

    // ── Headings ────────────────────────────────────────────────────────────
    if (/^h[1-6]$/.test(tag)) {
      // Must smart-join children — el.textContent concatenates text nodes
      // directly and loses spaces at Word run-boundaries just like join('').
      const parts = children.map(c => processNode(c, depth));
      let inner = '';
      for (const part of parts) {
        if (!part) continue;
        if (inner && !/\s$/.test(inner) && !/^\s/.test(part)) inner += ' ';
        inner += part;
      }
      const text = inner.trim();
      const isMinor = /^h[4-6]$/.test(tag);
      return isMinor
        ? '\n' + text + '\n'
        : '\n\n' + (tag === 'h1' ? text.toUpperCase() : text) + '\n';
    }

    // ── Paragraphs ──────────────────────────────────────────────────────────
    if (tag === 'p') {
      const parts = children.map(c => processNode(c, depth));
      // Smart-join: add a space at run boundaries where both sides are non-whitespace.
      // This fixes "A VPN" + "creates" → "A VPN creates" instead of "A VPNcreates"
      // which happens when Word stores adjacent bold/plain runs without a space inside them.
      let inner = '';
      for (const part of parts) {
        if (!part) continue;
        if (inner && !/\s$/.test(inner) && !/^\s/.test(part)) inner += ' ';
        inner += part;
      }
      return inner.trim() ? '\n' + inner.trim() + '\n' : '';
    }

    // ── Lists ───────────────────────────────────────────────────────────────
    if (tag === 'ul' || tag === 'ol') {
      return '\n' + children.map((c, i) => {
        if ((c as Element).tagName?.toLowerCase() !== 'li') return '';
        const content = processNode(c, depth + 1).trim();
        const bullet = tag === 'ol' ? `${i + 1}. ` : '- ';
        return '  '.repeat(depth) + bullet + content;
      }).filter(Boolean).join('\n') + '\n';
    }

    if (tag === 'li') {
      const parts = children.map(c => processNode(c, depth));
      let inner = '';
      for (const part of parts) {
        if (!part) continue;
        if (inner && !/\s$/.test(inner) && !/^\s/.test(part)) inner += ' ';
        inner += part;
      }
      return inner;
    }

    // ── Inline ──────────────────────────────────────────────────────────────
    if (tag === 'br') return '\n';
    if (tag === 'strong' || tag === 'b') {
      return children.map(c => processNode(c, depth)).join('');
    }
    if (tag === 'em' || tag === 'i') {
      return children.map(c => processNode(c, depth)).join('');
    }
    if (tag === 'code' || tag === 'pre') {
      return el.textContent ?? '';
    }

    // Default: recurse into children
    return children.map(c => processNode(c, depth)).join('');
  }

  const raw = processNode(doc.body);

  // Clean up: collapse 3+ consecutive blank lines to 2
  return raw.replace(/\n{3,}/g, '\n\n').trim();
}
