// Copied from ECMS Pro apps/web/src/app/core/i18n/ltr-number.ts (commit 22554e87), unchanged.
/** Bidi marks Intl's ar-EG adds around numbers and dates. */
const BIDI_MARKS = /[\u200e\u200f\u061c]/g;

const LRM = '\u200e';
const LRI = '\u2066';
const RLI = '\u2067';
const PDI = '\u2069';
/** Strong right-to-left letters (Arabic, Hebrew): a gap holding one («ج.م.», «م») keeps its own reading order. */
const RTL_LETTER = /[\u05d0-\u05ea\u0620-\u064a\u066e-\u06d3\u06d5\u06fa-\u06ff\u0750-\u077f\ufb1d-\ufdfd\ufe70-\ufefc]/;
const DIGIT = '[0-9\u0660-\u0669\u06f0-\u06f9]';
/** One number: digits with single separators between them («1,250.50», «٠٤/١٠/٢٠٢٦», «٤:٣٠»). */
const NUMBER_RUN = new RegExp(`${DIGIT}+(?:[.,:/\u066b\u066c]${DIGIT}+)*`, 'g');

function fence(gap: string): string {
  if (!gap) return '';
  if (!RTL_LETTER.test(gap)) return LRM + gap + LRM;
  const [, lead, core, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(gap)!;
  return LRM + lead + RLI + core + PDI + trail + LRM;
}

/**
 * Numbers read left to right in the Arabic UI too («٠١٢ ٧٩٦١ ٩٥٠٦», «١-٨٠ / ٢٠٦», «٣٠٠ ج.م.»): the value becomes a
 * left-to-right isolate, and every gap between its digit runs is fenced with LEFT-TO-RIGHT MARKs. `dir="ltr"` alone is
 * not enough: Arabic-Indic digits are "Arabic numbers" to the bidi algorithm, so spaces, «-» and letters between them
 * resolve right to left even inside it («٩٥٠٦ ٧٩٦١ ٠١٢»). A gap with Arabic letters (the currency, ص/م) is its own
 * right-to-left isolate, so it still reads correctly.
 */
export function ltrNumber(s: string): string {
  const t = s.replace(BIDI_MARKS, '');
  if (!t) return t;
  let out = '';
  let last = 0;
  for (const m of t.matchAll(NUMBER_RUN)) {
    out += fence(t.slice(last, m.index)) + m[0];
    last = m.index + m[0].length;
  }
  return LRI + out + fence(t.slice(last)) + PDI;
}
