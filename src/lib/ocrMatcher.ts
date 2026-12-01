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
export const REVIEWABLE_MATCH_PCT = 51;
export const AUTO_APPROVE_MATCH_PCT = 70;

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

const RECIPIENT_FIELD_PATTERNS = [
  /(?:ชื่อบัญชีปลายทาง|ชื่อบัญชีผู้รับ|ชื่อผู้รับ|บัญชีปลายทาง|บัญชีผู้รับ|ผู้รับ|โอนให้|ไปยัง)\s*[:：-]?\s*(.*)/i,
  /(?:beneficiary|recipient|account name|transfer\s+to|paid\s+to|\bto\b)\s*[:：-]?\s*(.*)/i,
];

const RECIPIENT_TERMS = [
  'คณะกรรมการนักเรียน',
  'สวนกุหลาบ',
  'ศิริโรจน์',
  'student council',
  'suankularb',
  'siriroj',
  'panit',
  '7573',
] as const;

const NON_RECIPIENT_LINE_RE =
  /^(?:transfer completed|transfer successful|payment completed|amount\b|total amount\b|fee\b|ค่าธรรมเนียม|ค่าบริการ|ยอดเงิน|จำนวนเงิน|ยอดโอน|ยอดชำระ|transaction\b|reference\b|วันที่|เวลา|date\b|time\b|from\b|ผู้โอน\b|ค่าธรรมเนียม)/i;

function isMaskedReceiverAccount(line: string): boolean {
  return /(?=.*[x*•])(?=.*\d)[x*•\d-]{6,}/i.test(line);
}

function cleanRecipientCandidate(value: string): string {
  return value
    .split(/(?:จำนวนเงิน|ยอดเงิน|ยอดโอน|ยอดชำระ|amount|fee|ค่าธรรมเนียม|reference|transaction id|date|time)\b/i)[0]
    .split(/[|•]/)[0]
    .replace(/^[\s:：-]+|[\s,;:：-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractRecipientName(ocrText: string): string | null {
  const lines = ocrText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const appendReceiverContinuation = (startIndex: number, candidate: string): string => {
    const parts = candidate ? [candidate] : [];
    for (let offset = 1; offset <= 3 && startIndex + offset < lines.length; offset += 1) {
      const line = lines[startIndex + offset];
      if (NON_RECIPIENT_LINE_RE.test(line)) break;
      const containsReceiverTerm = RECIPIENT_TERMS.some((term) =>
        normalizeOcrText(line).includes(normalizeOcrText(term)),
      );
      if (!containsReceiverTerm && !isMaskedReceiverAccount(line)) break;
      parts.push(line);
    }
    return cleanRecipientCandidate(parts.join(' '));
  };

  for (let index = 0; index < lines.length; index += 1) {
    for (const pattern of RECIPIENT_FIELD_PATTERNS) {
      const match = lines[index].match(pattern);
      if (!match) continue;

      const candidate = appendReceiverContinuation(index, cleanRecipientCandidate(match[1]));
      if (candidate.length >= 2) return candidate.slice(0, 64);
    }
  }

  const receiverLineIndexes = lines
    .map((line, index) => ({
      line,
      index,
      hasReceiverTerm: RECIPIENT_TERMS.some((term) =>
        normalizeOcrText(line).includes(normalizeOcrText(term)),
      ),
    }))
    .filter((entry) => entry.hasReceiverTerm)
    .map((entry) => entry.index);
  if (receiverLineIndexes.length > 0) {
    const startIndex = receiverLineIndexes[0];
    const endIndex = Math.min(receiverLineIndexes[receiverLineIndexes.length - 1], startIndex + 3);
    const candidateLines = lines.slice(startIndex, endIndex + 1)
      .filter((line) => !NON_RECIPIENT_LINE_RE.test(line));
    const nextLine = lines[endIndex + 1];
    if (nextLine && isMaskedReceiverAccount(nextLine)) candidateLines.push(nextLine);
    const candidate = cleanRecipientCandidate(candidateLines.join(' '));
    if (candidate.length >= 2) return candidate.slice(0, 64);
  }

  return null;
}

export function matchesExpectedRecipientName(receiverName: string | null): boolean {
  if (!receiverName) return false;
  const text = normalizeOcrText(receiverName);
  const personalOrAccountSignals = ['ศิริโรจน์', 'siriroj', 'panit', '7573'];
  if (personalOrAccountSignals.some((keyword) => text.includes(normalizeOcrText(keyword)))) {
    return true;
  }
  const organizationSignals = ['คณะกรรมการนักเรียน', 'student council', 'สวนกุหลาบ', 'suankularb'];
  return organizationSignals.filter((keyword) => text.includes(normalizeOcrText(keyword))).length >= 2;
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
  const recipientContext = hasRecipientMismatchEvidence(ocrText);

  if (recipientContext && matched.length >= MIN_RECIPIENT_KEYWORD_MATCHES) {
    return 100;
  }
  if (recipientContext && matched.length === 2) return 65;
  if (recipientContext && matched.length === 1 && hasDistinctiveKeyword(ocrText)) return 55;

  return Math.min(99, Math.max(0, Math.round((matched.length / 4) * 100)));
}

function normalizeOcrDigits(input: string): string {
  return input.replace(/[๐-๙]/g, (digit) => String('๐๑๒๓๔๕๖๗๘๙'.indexOf(digit)));
}

const AMOUNT_PATTERN = String.raw`(?:\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)`;
const AMOUNT_SUFFIX_RE = new RegExp(
  String.raw`(${AMOUNT_PATTERN})[ \t]*(?:บาท|baht|THB|฿)(?![ \t]*\d)`,
  'gi',
);
const AMOUNT_PREFIX_RE = new RegExp(
  String.raw`(?:บาท|baht|THB|฿)[ \t]*(${AMOUNT_PATTERN})`,
  'gi',
);
const FEE_AMOUNT_RE = new RegExp(
  String.raw`(?:ค่าธรรมเนียม|ค่าบริการ|\bfee\b)[ \t]*[:：-]?[ \t]*(?:(?:บาท|baht|THB|฿)[ \t]*)?${AMOUNT_PATTERN}[ \t]*(?:บาท|baht|THB|฿)?`,
  'gi',
);
const LABELED_AMOUNT_RE = new RegExp(
  String.raw`(?:ยอดเงิน|จำนวนเงิน|ยอดโอน|เงินที่โอน|ยอดชำระ|transfer(?:red)? amount|total amount|paid amount|amount|total paid|paid)[ \t]*[:：-]?[ \t]*(?:(?:บาท|baht|THB|฿)[ \t]*)?(${AMOUNT_PATTERN})[ \t]*(?:บาท|baht|THB|฿)?`,
  'i',
);
const REFERENCE_RE =
  /(?:เลขที่รายการ|เลขที่ทำรายการ|เลขอ้างอิง|หมายเลขอ้างอิง|รหัสอ้างอิง|หมายเลขรายการ|reference(?:\s*(?:no|number|id))?|transaction\s*(?:id|no|number|ref)|txn\s*(?:id|no|ref)|trans\s*ref)\s*[.:#-]?\s*([A-Z0-9][A-Z0-9-]{5,})/i;
const TIMESTAMP_RE =
  /(?:\b\d{4}[/-]\d{1,2}[/-]\d{1,2}|\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4})(?:[ T,]+\d{1,2}:\d{2}(?::\d{2})?)?/;
const TEXT_DATE_RE =
  /\b\d{1,2}\s+(?:มกราคม|กุมภาพันธ์|มีนาคม|เมษายน|พฤษภาคม|มิถุนายน|กรกฎาคม|สิงหาคม|กันยายน|ตุลาคม|พฤศจิกายน|ธันวาคม|ม\.ค\.|ก\.พ\.|มี\.ค\.|เม\.ย\.|พ\.ค\.|มิ\.ย\.|ก\.ค\.|ส\.ค\.|ก\.ย\.|ต\.ค\.|พ\.ย\.|ธ\.ค\.|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{2,4}(?:[ ,T]+\d{1,2}:\d{2}(?::\d{2})?)?/i;

const PROVIDER_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bk\s*plus\b|\bk\s*bank\b|\bkbank\b|\bmake(?:\s+by)?\s+kbank\b|กสิกร/, 'KBank'],
  [/\bscb\b|ไทยพาณิชย์/, 'SCB'],
  [/\btrue\s*money\b|\btruemoney\b|ทรูมันนี่/, 'TrueMoney'],
  [/\bbbl\b|\bbangkok\s*bank\b|กรุงเทพ/, 'Bangkok Bank'],
  [/\bkrungthai\b|\bktb\b|กรุงไทย/, 'Krungthai'],
  [/\bkrungsri\b|\bbay\b|กรุงศรี/, 'Krungsri'],
  [/\bttb\b|\btmb\b|\bthanachart\b|ทหารไทยธนชาต/, 'ttb'],
  [/\bgsb\b|ออมสิน/, 'GSB'],
  [/\buob\b|ยูโอบี/, 'UOB'],
  [/\bcimb\b|ซีไอเอ็มบี/, 'CIMB'],
  [/\bbaac\b|ธ\.ก\.ส\.|เพื่อการเกษตร/, 'BAAC'],
  [/\bghb\b|อาคารสงเคราะห์/, 'GHB'],
  [/\bkkp\b|เกียรตินาคิน/, 'KKP'],
];

export function extractSlipReference(ocrText: string): string | null {
  const match = normalizeOcrDigits(ocrText).match(REFERENCE_RE);
  return match?.[1]?.slice(0, 40) ?? null;
}

export function extractSlipTimestamp(ocrText: string): string | null {
  const text = normalizeOcrDigits(ocrText);
  return (text.match(TIMESTAMP_RE) ?? text.match(TEXT_DATE_RE))?.[0]?.slice(0, 32) ?? null;
}

export function extractSlipProvider(ocrText: string): string | null {
  const text = normalizeOcrText(ocrText);
  const knownProvider = PROVIDER_PATTERNS.find(([pattern]) => pattern.test(text))?.[1];
  if (knownProvider) return knownProvider;
  const thaiBank = ocrText.match(/ธนาคาร\s*([ก-๙]+)/);
  if (thaiBank) return `ธนาคาร${thaiBank[1]}`.slice(0, 20);
  const genericBank = text.match(/\b([a-z][a-z0-9 ]{1,20})\s+bank\b/i);
  return genericBank?.[1]?.trim().replace(/\s+/g, ' ').slice(0, 20) ?? null;
}

/**
 * Parses the first positive Thai-baht amount from the OCR text (skipping 0.00 fees).
 * Enhanced with multi-strategy extraction for various bank layouts (English/Thai, multi-line).
 * Returns null when unparseable. NEVER falls back to the QR-decoded amount.
 */
export function parseOcrAmount(ocrText: string): number | null {
  const normalizedText = normalizeOcrDigits(ocrText);
  const lines = normalizedText.split(/\r?\n/);
  
  // Strip fee lines completely (they always show 0.00 and confuse amount detection)
  const amountLines = lines
    .map((line) => line.replace(FEE_AMOUNT_RE, ' '))
    .filter((line) => line.trim().length > 0);

  // Strategy 1: Labeled amount patterns (ยอดเงิน, Amount, etc.) — highest priority
  for (const line of amountLines) {
    const labeled = line.match(LABELED_AMOUNT_RE);
    if (labeled) {
      const amount = Number.parseFloat(labeled[1].replace(/,/g, ''));
      if (Number.isFinite(amount) && amount > 0) return amount;
    }
  }

  // Strategy 2: Amount with Baht/THB/฿ marker (suffix or prefix) — adjacent or same line
  const amountText = amountLines.join('\n');
  for (const re of [AMOUNT_SUFFIX_RE, AMOUNT_PREFIX_RE]) {
    re.lastIndex = 0;
    for (const match of amountText.matchAll(re)) {
      const numericText = match[1] ?? match[2];
      if (!numericText) continue;
      const numeric = Number.parseFloat(numericText.replace(/,/g, ''));
      if (Number.isFinite(numeric) && numeric > 0) {
        return numeric;
      }
    }
  }

  // Strategy 3: Multi-line detection — amount within 2 lines of keywords
  const amountKeywords = /(?:ยอดเงิน|จำนวนเงิน|ยอดโอน|เงินที่โอน|ยอดชำระ|transfer(?:red)? amount|total amount|paid amount|amount|total paid|paid)/i;
  const bahtMarkers = /(?:บาท|baht|THB|฿)/i;
  
  for (let i = 0; i < amountLines.length; i++) {
    const line = amountLines[i];
    if (amountKeywords.test(line) || bahtMarkers.test(line)) {
      // Check this line and next 2 lines for standalone numbers
      for (let offset = 0; offset <= 2 && i + offset < amountLines.length; offset++) {
        const targetLine = amountLines[i + offset];
        // Extract clean number patterns: 1,234.56 or 1234.56 or 1,234 or 1234
        const numberMatch = targetLine.match(/\b(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\b/);
        if (numberMatch) {
          const amount = Number.parseFloat(numberMatch[1].replace(/,/g, ''));
          // Only accept amounts >= 1 THB (ignore dates/times/refs which are usually > 100)
          if (Number.isFinite(amount) && amount >= 1 && amount <= 100000) {
            return amount;
          }
        }
      }
    }
  }

  // Strategy 4: Last resort — any standalone positive number between 1-100000 THB near baht markers
  const linesWithBaht = amountLines.filter(line => bahtMarkers.test(line));
  for (const line of linesWithBaht) {
    const numberMatch = line.match(/\b(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\b/);
    if (numberMatch) {
      const amount = Number.parseFloat(numberMatch[1].replace(/,/g, ''));
      if (Number.isFinite(amount) && amount >= 1 && amount <= 100000) {
        return amount;
      }
    }
  }

  return null;
}

export interface ParsedSlipOcrFields {
  matchPct: number;
  amount: number | null;
  reference: string | null;
  timestamp: string | null;
  provider: string | null;
  receiverName: string | null;
  receiverNameMatched: boolean;
  recipientMismatch: boolean;
}

export function parseSlipOcrFields(ocrText: string): ParsedSlipOcrFields {
  const matchPct = computeRecipientMatchPct(ocrText);
  const receiverName = extractRecipientName(ocrText);
  const receiverNameMatched = matchesExpectedRecipientName(receiverName);
  return {
    matchPct,
    amount: parseOcrAmount(ocrText),
    reference: extractSlipReference(ocrText),
    timestamp: extractSlipTimestamp(ocrText),
    provider: extractSlipProvider(ocrText),
    receiverName,
    receiverNameMatched,
    recipientMismatch: receiverName !== null && !receiverNameMatched,
  };
}
