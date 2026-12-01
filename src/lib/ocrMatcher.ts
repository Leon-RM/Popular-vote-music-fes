/**
 * Pure-function OCR matching utilities for the slip-verification pipeline.
 * No I/O, no DOM dependencies — fully unit-testable.
 */

export const THAI_KEYWORDS = [
  'คณะกรรมการนักเรียน',
  'สวนกุหลาบ',
  'ธนบุรี',
  'ศิริโรจน์',
  '7573',
] as const;

export const ENGLISH_KEYWORDS = [
  'student council',
  'siriroj',
  'panit',
  'suankularb',
  'thonburi',
] as const;

/** Recipient-specific terms used to identify strong OCR evidence. */
export const DISTINCTIVE_KEYWORDS = [
  'siriroj',
  'panit',
  'ศิริโรจน์',
  '7573',
  'student council',
  'คณะกรรมการนักเรียน',
  'สวนกุหลาบ',
] as const;

export const MIN_RECIPIENT_KEYWORD_MATCHES = 3;
export const MIN_RECIPIENT_MATCH_PCT = 100;

const ALL_KEYWORDS: readonly string[] = [...THAI_KEYWORDS, ...ENGLISH_KEYWORDS];

/**
 * Normalizes Thai + English OCR text for fuzzy keyword matching:
 * - lowercase
 * - strip Thai tone marks & silent/diacritic marks (U+0E47..U+0E4E)
 * - strip punctuation and ellipsis ("...")
 * - collapse whitespace
 */
export function normalizeOcrText(input: string): string {
  return input
    .toLowerCase()
    .replace(/[\u0E47-\u0E4E]/g, '')
    .replace(/[.,…\-_'"()[\]{}:;/\\|!?•*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Returns true when the OCR text contains at least one distinctive keyword.
 */
export function hasDistinctiveKeyword(ocrText: string): boolean {
  const text = normalizeOcrText(ocrText);
  if (!text) return false;
  return DISTINCTIVE_KEYWORDS.some((kw) => text.includes(normalizeOcrText(kw)));
}

/**
 * Detects a readable recipient field that contains none of the configured recipient names.
 * A missing keyword without recipient-field context is treated as uncertain OCR instead.
 */
export function hasRecipientMismatchEvidence(ocrText: string): boolean {
  return /ผู้รับ|ไปยัง|โอนให้|ชื่อบัญชีปลายทาง|\b(?:to|recipient|beneficiary)\b/i.test(ocrText);
}

/**
 * Scores OCR text 0–100 against the recipient keyword set.
 * Normalizes against a 4-keyword target (since real slips are typically Thai-only or English-only).
 * Returns 100 only when at least three recipient keywords appear with recipient-field
 * context. All lower counts stay below 100 and cannot pass the submission gate.
 */
export function computeRecipientMatchPct(ocrText: string): number {
  const text = normalizeOcrText(ocrText);
  if (!text) return 0;
  const matched = ALL_KEYWORDS.filter((kw) => text.includes(normalizeOcrText(kw)));
  if (matched.length === 0) return 0;

  if (
    hasRecipientMismatchEvidence(ocrText) &&
    matched.length >= MIN_RECIPIENT_KEYWORD_MATCHES
  ) {
    return 100;
  }

  return Math.min(99, Math.max(0, Math.round((matched.length / 4) * 100)));
}

// Matches suffix ("50.00 บาท", "1,234.50 THB", "50 ฿") or prefix ("THB 50.00", "฿50.00", "จำนวนเงิน 50.00")
// Uses horizontal whitespace and (?!\s*\d) on suffix so "...7573 THB 25.00" parses 25.00 instead of 7573.
const AMOUNT_SUFFIX_RE = /(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)[ \t]*(?:บาท|THB|฿)(?![ \t]*\d)/gi;
const AMOUNT_PREFIX_RE = /(?:THB|฿|จำนวนเงิน|จำนวน)[ \t]*:?[ \t]*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/gi;

/**
 * Parses the first positive Thai-baht amount from the OCR text (skipping 0.00 fees).
 * Returns null when unparseable. NEVER falls back to the QR-decoded amount.
 */
export function parseOcrAmount(ocrText: string): number | null {
  for (const re of [AMOUNT_SUFFIX_RE, AMOUNT_PREFIX_RE]) {
    re.lastIndex = 0;
    for (const match of ocrText.matchAll(re)) {
      const numeric = Number.parseFloat(match[1].replace(/,/g, ''));
      if (Number.isFinite(numeric) && numeric > 0) {
        return numeric;
      }
    }
  }
  return null;
}
