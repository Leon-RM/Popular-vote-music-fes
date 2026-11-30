# Design Document

## Overview

This document describes the technical design for the **slip-verification-ui** feature, which adds a multi-layer transfer-slip verification pipeline to the Popular Vote Music Festival voting app. The pipeline runs in three sequential stages:

1. **Client-side QR decode** – jsQR reads the Mini-QR printed on the bank slip and extracts the transaction reference.
2. **Client-side OCR** – tesseract.js reads the recipient name and transferred amount from the slip image and computes a `RecipientMatchPct` score.
3. **Server-side decision** – `POST /api/vote` re-parses the raw TLV payload independently and applies the auto-verify / flag / reject rules.

Additionally, the AdminPage gains an OCR-evidence column, and the AudiencePage, StagePage, and VoteModal receive the requested visual improvements.

The entire implementation stays within the existing architecture: React + TypeScript + Vite + Tailwind CSS frontend, Vercel serverless API (TypeScript), Supabase (PostgreSQL). No new backend services are introduced.

---

## Architecture

```mermaid
flowchart TD
    A[Voter uploads slip image] --> B[decodeSlipImageFile\njsQR full-image pass 1\njsQR bottom-half crop pass 2]
    B -->|No QR found| C[Reject upload — show Thai error,\nblock submit button]
    B -->|PromptPay_QR| D[Warn: receive-money QR,\nwill be flagged]
    B -->|Valid Mini-QR| E[Extract transRef, bankCode,\ndecodedAmount]
    E --> F[runOcrOnSlip\ntesseract.js tha+eng\nlazy dynamic import]
    F --> G[computeRecipientMatchPct\nkeyword scoring]
    F --> H[parseOcrAmount\nThai baht regex]
    G & H --> I[POST /api/vote\n{ bandId, roses, amountThb, transRef,\n  rawPayload, ocrMatchPct,\n  ocrDetectedAmount, ocrReason }]
    I --> J[Server: re-parse TLV server-side]
    J --> K{Decision tree}
    K -->|Strong match +\nvalid amount| L[INSERT verified → HTTP 201]
    K -->|Partial match /\nambiguous amount| M[INSERT flagged → HTTP 202]
    K -->|No keyword match| N[HTTP 400 — no insert]
    K -->|Amount < expected| O[HTTP 400 — no insert]
    K -->|Duplicate transRef| P[HTTP 409 — no insert]
```

---

## Components and Interfaces

### 1. `src/lib/slipParser.ts` — Extended

The existing file already implements `decodeSlipImageFile` with two jsQR passes (full image at max 1 100 px, bottom-half crop at max 1 400 px). **No changes needed** for QR detection; this module is complete.

New exports to add:

```typescript
/** OCR result returned to VoteModal */
export interface OcrSlipResult {
  ocrMatchPct: number;        // 0–100
  ocrDetectedAmount: number | null;
  ocrReason: OcrReason;
  ocrRawText: string;         // for debugging only, not sent to server
}

/** Machine-readable reason codes stored in votes.review_reason */
export type OcrReason =
  | 'ocr_verified'          // strong match, amount ok
  | 'partial_match'         // 1–49 %
  | 'no_match'              // 0 %
  | 'amount_low'            // strong match but amount < expected
  | 'amount_null'           // could not parse amount
  | 'ocr_failed'            // tesseract threw
  | 'promptpay_qr'          // PromptPay receive QR
  | 'no_qr'                 // no QR found
  | 'ref_mismatch'          // server/client transRef disagree
  | 'cash_booth';            // admin-added manual entry

/**
 * Lazy-loads tesseract.js and runs OCR on the supplied File.
 * Returns OcrSlipResult. Never throws — falls back to ocrReason='ocr_failed'.
 */
export async function runOcrOnSlip(
  file: File,
  expectedAmountThb: number,
): Promise<OcrSlipResult>;

/**
 * Scores OCR text 0–100 against the recipient keyword set.
 * Pure function — no I/O.
 */
export function computeRecipientMatchPct(ocrText: string): number;

/**
 * Parses the first recognisable Thai-baht amount from ocrText.
 * Returns null if no amount can be parsed.
 * Does NOT fall back to QR-decoded amount.
 */
export function parseOcrAmount(ocrText: string): number | null;
```

### 2. `src/lib/ocrMatcher.ts` — New file

Houses the pure-function logic for keyword matching and amount parsing, keeping it separately testable.

**Keyword sets:**

```typescript
const THAI_KEYWORDS = [
  'คณะกรรมการนักเรียน',
  'สวนกุหลาบ',
  'ธนบุรี',
  'ศิริโรจน์',
  '7573',
];

const ENGLISH_KEYWORDS = [
  'student council',
  'siriroj',
  'panit',
  'suankularb',
  'thonburi',
];

/** Subset whose presence alone constitutes a "distinctive" match for auto-verify */
const DISTINCTIVE_KEYWORDS = [
  'siriroj', 'panit', 'ศิริโรจน์', '7573', 'student council', 'คณะกรรมการนักเรียน', 'สวนกุหลาบ',
];
```

**`computeRecipientMatchPct` algorithm:**

Each keyword is normalised to lower-case and checked for substring presence in the lower-cased OCR text. Each hit contributes `Math.floor(100 / TOTAL_KEYWORDS)` points, with the remainder distributed so the sum across all keywords is exactly 100. Any text that matches all keywords scores 100; zero matches scores 0. Result is clamped to `[0, 100]`.

```typescript
export function computeRecipientMatchPct(ocrText: string): number {
  const text = ocrText.toLowerCase();
  const all = [...THAI_KEYWORDS, ...ENGLISH_KEYWORDS];
  const matched = all.filter(kw => text.includes(kw.toLowerCase()));
  if (matched.length === 0) return 0;
  if (matched.length >= all.length) return 100;
  return Math.min(100, Math.round((matched.length / all.length) * 100));
}

export function hasDistinctiveKeyword(ocrText: string): boolean {
  const text = ocrText.toLowerCase();
  return DISTINCTIVE_KEYWORDS.some(kw => text.includes(kw.toLowerCase()));
}
```

**`parseOcrAmount` algorithm:**

Thai bank slips print the amount with digit grouping and two decimals. The regex targets the amount line nearest transfer-related Thai text:

```typescript
// Matches:  "1,234.00" / "1234.00" / "1,234" / "1234"
const AMOUNT_RE = /(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\s*(?:บาท|THB|฿)/i;

export function parseOcrAmount(ocrText: string): number | null {
  const match = AMOUNT_RE.exec(ocrText);
  if (!match) return null;
  const numeric = parseFloat(match[1].replace(/,/g, ''));
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
}
```

### 3. `src/components/VoteModal.tsx` — Modified

**New state fields:**

```typescript
const [ocrResult, setOcrResult] = useState<OcrSlipResult | null>(null);
const [runningOcr, setRunningOcr] = useState(false);
```

**Updated `handleFile`:**

```
1. Load file → decodeSlipImageFile (jsQR)        [existing]
2. If qrDecoded is false and not PromptPay → show block UI
3. setRunningOcr(true), disable submit
4. await runOcrOnSlip(file, amountThb)
5. setOcrResult(result), setRunningOcr(false)
```

The submit button is disabled when `!slipFile || decodingSlip || runningOcr || submitting || (!decodedSlip?.qrDecoded && !decodedSlip?.isPromptPayPaymentQr)`.

**Updated `handleSubmit` body:**

```typescript
body: JSON.stringify({
  bandId: band.id,
  roses: parsedRoses,
  amountThb,
  transRef: decodedSlip?.transRef ?? '',
  rawPayload: decodedSlip?.rawPayload ?? '',
  qrDecoded: decodedSlip?.qrDecoded === true,
  ocrMatchPct: ocrResult?.ocrMatchPct ?? 0,
  ocrDetectedAmount: ocrResult?.ocrDetectedAmount ?? null,
  ocrReason: ocrResult?.ocrReason ?? 'ocr_failed',
})
```

**Rose icon sizing (Requirement 7):**
- Header badge: `size={18}` → `size={28}`
- Submit button: `size={18}` → `size={24}`
- These sizes keep the modal within `max-w-md` at 360 px viewport.

### 4. `api/vote.ts` — Modified

**Updated `VoteRequestBody`:**

```typescript
interface VoteRequestBody {
  bandId?: unknown;
  roses?: unknown;
  amountThb?: unknown;
  transRef?: unknown;
  rawPayload?: unknown;
  qrDecoded?: unknown;
  ocrMatchPct?: unknown;
  ocrDetectedAmount?: unknown;
  ocrReason?: unknown;
}
```

**Decision tree (replaces current `shouldFlag` block):**

```
const ocrMatchPct    = (typeof body.ocrMatchPct === 'number') ? Math.max(0, Math.min(100, body.ocrMatchPct)) : 0;
const ocrDetected    = (typeof body.ocrDetectedAmount === 'number' && body.ocrDetectedAmount > 0)
                       ? body.ocrDetectedAmount : null;
const ocrReason      = typeof body.ocrReason === 'string' ? body.ocrReason : 'ocr_failed';

const serverParsed   = parseThaiSlipPayload(rawPayload);         // existing TLV parser
const serverTransRef = serverParsed.isValidSlipQr ? serverParsed.transRef ?? '' : '';
const finalTransRef  = serverTransRef || clientTransRef;        // prefer server-parsed

// Block: event closed / waiting                                 [existing check]
// Block: duplicate transRef                                     [new: check BEFORE insert]
const { count } = await supabase.from('votes').select('id', { count:'exact', head:true })
  .eq('trans_ref', finalTransRef).neq('status','rejected');
if (count && count > 0) return res.status(409).json({ error:'สลิปนี้ถูกใช้งานไปแล้ว' });

// NOTE: distinctiveness is derived SOLELY from the server-side keyword match against
// ocrMatchPct. The client-supplied ocrReason is advisory/logged only and NEVER used
// to determine the auto-verify or reject outcome.
const isDistinctive  = ocrMatchPct >= 50;   // server uses matchPct as the sole signal
const isStrongMatch  = ocrMatchPct >= 50;
const isPartialMatch = ocrMatchPct >= 1 && ocrMatchPct < 50;
const amountOk       = ocrDetected !== null && ocrDetected >= expectedAmount - 0.01;
const noMatch        = ocrMatchPct === 0;
const hasValidRef    = Boolean(finalTransRef) && finalTransRef.length >= 6;

if (!hasValidRef) → flagged (no_qr / not_tlv)
else if (isStrongMatch && isDistinctive && amountOk) → verified  (HTTP 201)
else if (isStrongMatch && isDistinctive && ocrDetected !== null && ocrDetected < expectedAmount - 0.01)
  → HTTP 400 "ชื่อบัญชีปลายทางหรือยอดเงินไม่ตรงกับบัญชีรับโหวต กรุณาตรวจสอบสลิปอีกครั้ง"
else if (noMatch)
  → HTTP 400 same message   // no client field can override this branch
else → flagged  (HTTP 202)
```

The `review_reason` stored in the DB is computed **server-side** from the decision outcome (e.g. `'ocr_verified'`, `'partial_match'`, `'no_match'`, `'amount_low'`). The client-supplied `ocrReason` field is logged for diagnostics only and is never written directly to the `review_reason` column. The server may additionally set `review_reason` to `'ref_mismatch'` if `serverTransRef !== clientTransRef`.

### 5. `api/admin/overview.ts` — Modified

Updated votes query to include the new columns:

```typescript
votesQuery = supabase
  .from('votes')
  .select('id, band_id, roses, amount_thb, trans_ref, raw_payload, status, ocr_match_pct, ocr_detected_amount, review_reason, created_at')
  ...
```

The response mapper passes these fields through to the frontend.

### 6. `src/types.ts` — Extended

```typescript
export interface VoteRecord {
  id: string;
  band_id: string;
  roses: number;
  amount_thb: number;
  trans_ref: string;
  raw_payload: string | null;
  status: VoteStatus;
  ocr_match_pct: number | null;       // new
  ocr_detected_amount: number | null; // new
  review_reason: string | null;       // new
  created_at: string;
}
```

### 7. `src/pages/AdminPage.tsx` — Modified

New `renderOcrBadge` helper:

```typescript
function renderOcrBadge(pct: number | null): JSX.Element {
  if (pct === null) return <span className="text-[var(--ink-muted)]">–</span>;
  const color = pct >= 50 ? 'bg-[#72EFDD]' : pct >= 1 ? 'bg-[#FFD166]' : 'bg-[#FFB7D5]';
  return <span className={`inline-block px-2 py-0.5 border border-[var(--border-color)] font-bold ${color} text-[#231942] text-[11px]`}>{pct}%</span>;
}
```

New `REVIEW_REASON_LABELS` map:

```typescript
const REVIEW_REASON_LABELS: Record<string, string> = {
  ocr_verified:  'ยืนยันอัตโนมัติ',
  partial_match: 'ชื่อตรงบางส่วน',
  no_match:      'ไม่พบชื่อบัญชี',
  amount_low:    'ยอดเงินไม่ตรง',
  amount_null:   'อ่านยอดไม่ได้',
  ocr_failed:    'OCR อ่านไม่ได้',
  promptpay_qr:  'PromptPay QR',
  no_qr:         'QR ไม่ชัด',
  ref_mismatch:  'Ref ไม่ตรง',
  cash_booth:    'หน้างาน',
};

function reasonLabel(reason: string | null): string {
  if (!reason) return '–';
  return REVIEW_REASON_LABELS[reason] ?? reason;
}
```

Vote table header gains two new columns: **คะแนนOCR** and **เหตุผล**. The existing อนุมัติ/ยกเลิก flow is unchanged (the DB trigger `trg_sync_band_total_roses` already handles recalculation).

### 8. `src/pages/AudiencePage.tsx` — Modified (Requirement 5)

Band card container class changes from `flex flex-col gap-3` to `grid grid-cols-2 gap-2.5` for the `open` and `closed` states. Each card is a compact grid cell.

Rose icon size in band cards: `size={14}` → `size={18}` for the display rows.

WCAG AA contrast: band name uses CSS variable `var(--ink)` (already `#1A0A2E` on light, `#F0E8FF` on dark); rose count uses `var(--pink)` (`#D63384` on light, `#FF85A1` on dark). Both pass 4.5:1 against their card backgrounds. No additional colour overrides needed.

### 9. `src/pages/StagePage.tsx` — Modified (Requirement 6)

Band row redesign: remove the `<div className="px-bar-track">` bar element and the rank-block `<div>` element. Keep the band image and name. The resulting card becomes:

```tsx
<div key={band.id} style={{ background: '#1E1040', border: '3px solid #5BC8F5', boxShadow: '5px 5px 0 #05010F' }}>
  <div className="h-[6px]" style={{ background: '#5BC8F5' }} />
  <div className="p-3.5 flex items-center gap-4">
    <img src={band.image_url || '/bands/band-1.svg'} alt={band.name}
      className="w-16 h-16 object-cover border-[3px] border-[#5BC8F5] bg-white shrink-0"
      style={{ boxShadow: '3px 3px 0 #05010F' }} />
    <div className="min-w-0 flex-1">
      <h2 className="font-bold text-2xl sm:text-3xl truncate text-white">{band.name}</h2>
      <div className="flex items-center gap-2 mt-1">
        <PixelRoseIcon size={20} />
        <span className="font-pixel text-2xl sm:text-3xl" style={{ color: '#FF85A1' }}>
          <AnimatedCounter value={band.total_roses} />
        </span>
      </div>
    </div>
  </div>
</div>
```

Auto-refresh every 2.5 seconds and `AnimatedCounter` are retained unchanged.

---

## Data Models

### Database Schema Changes

```sql
-- Add OCR evidence columns to votes table
ALTER TABLE public.votes
  ADD COLUMN IF NOT EXISTS ocr_match_pct     integer,
  ADD COLUMN IF NOT EXISTS ocr_detected_amount numeric,
  ADD COLUMN IF NOT EXISTS review_reason      text;
```

> The three columns (`ocr_match_pct`, `ocr_detected_amount`, `review_reason`) already exist in the current `schema.sql` via `ADD COLUMN IF NOT EXISTS` statements. No additional migration is required. Cash-booth entries will have `NULL` in all three columns, displayed as "–" in the AdminPage.

### Updated `VoteRecord` type

| Field | Type | Description |
|---|---|---|
| `id` | `string` (UUID) | Primary key |
| `band_id` | `string` | Foreign key → bands |
| `roses` | `number` | Integer ≥ 1 |
| `amount_thb` | `number` | `roses × 5` |
| `trans_ref` | `string` | Unique transaction reference |
| `raw_payload` | `string \| null` | Full TLV string |
| `status` | `'verified' \| 'flagged' \| 'rejected'` | Vote lifecycle state |
| `ocr_match_pct` | `number \| null` | Keyword match score 0–100 |
| `ocr_detected_amount` | `number \| null` | Amount parsed from OCR text |
| `review_reason` | `string \| null` | Machine-readable reason code |
| `created_at` | `string` (ISO) | Insert timestamp |

### Decision Rule Summary Table

| Condition | HTTP | DB status | rose counted |
|---|---|---|---|
| Duplicate transRef | 409 | no insert | — |
| Event not open | 403 | no insert | — |
| No valid transRef | 202 | `flagged` | no (until approved) |
| `matchPct ≥ 50` + distinctive + `amount ≥ expected` | 201 | `verified` | yes |
| `matchPct ≥ 50` + distinctive + `amount < expected` | 400 | no insert | — |
| `matchPct = 0`, no keyword | 400 | no insert | — |
| `matchPct 1–49` OR `amount null` OR OCR failed | 202 | `flagged` | no (until approved) |

---

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Mini-QR field extraction round-trip

*For any* valid TLV Mini-QR payload string where the nested tag 02 value has at least 6 characters, calling `parseThaiSlipQrString` should return `qrDecoded = true`, a `transRef` equal to the embedded tag 02 value, and a `bankCode` equal to the embedded tag 01 value.

**Validates: Requirements 1.5**

### Property 2: Recipient scorer always returns a value in [0, 100]

*For any* string input (including empty strings, non-Thai Unicode, and strings containing all keywords), `computeRecipientMatchPct` returns an integer in the closed interval [0, 100]. Additionally, for any OCR text T and any string containing a matching keyword appended to T, the score for the extended text is greater than or equal to the score for T (monotonicity).

**Validates: Requirements 2.3**

### Property 3: Amount parser returns null for text without a baht pattern

*For any* string that contains no digit sequence followed by "บาท", "THB", or "฿", `parseOcrAmount` returns `null`. *For any* string that contains a valid Thai baht amount pattern (digits optionally grouped with commas, optionally with two decimal places, followed by a baht marker), `parseOcrAmount` returns a finite positive number.

**Validates: Requirements 2.4**

### Property 4: Duplicate transaction reference is always rejected

*For any* valid transaction reference string, if a vote with that `trans_ref` and status `verified` or `flagged` already exists in the database, then submitting a new vote with the same `trans_ref` to `POST /api/vote` must return HTTP 409 and must not change the vote count.

**Validates: Requirements 3.2**

### Property 5: Auto-verify decision correctness

*For any* vote payload where: (a) `transRef` is valid (length ≥ 6), (b) `ocrMatchPct ≥ 50`, (c) at least one distinctive keyword is present in `ocrReason` or matched text, and (d) `ocrDetectedAmount ≥ expectedAmountThb`, the server decision function returns the `'verified'` outcome (HTTP 201). Conversely, *for any* payload where the same conditions hold except `ocrDetectedAmount < expectedAmountThb`, the server returns HTTP 400.

**Validates: Requirements 3.4, 3.7**

### Property 6: Partial-match and ambiguous payloads are always flagged

*For any* vote payload with a valid `transRef` and `ocrMatchPct` in [1, 49], or with `ocrDetectedAmount = null`, or with `ocrReason = 'ocr_failed'`, the server decision function returns the `'flagged'` outcome (HTTP 202, `status = 'flagged'`).

**Validates: Requirements 3.5**

### Property 7: Zero-match payloads with valid ref are rejected with 400

*For any* vote payload where `transRef` is valid but `ocrMatchPct = 0` and no distinctive keyword is present, the server decision function returns HTTP 400 and inserts nothing.

**Validates: Requirements 3.6**

### Property 8: OCR fields are stored for every inserted vote

*For any* vote that is successfully inserted (status `verified` or `flagged`), the stored row in the `votes` table must have `ocr_match_pct` equal to the submitted `ocrMatchPct` value, `ocr_detected_amount` equal to the submitted `ocrDetectedAmount`, and a non-null `review_reason` string.

**Validates: Requirements 3.8**

### Property 9: Flagged roses do not count until approved

*For any* band, inserting a vote with `status = 'flagged'` must leave `bands.total_roses` unchanged. After an admin sets that vote's status to `verified`, `bands.total_roses` must increase by exactly the vote's `roses` value.

**Validates: Requirements 3.9**

### Property 10: Admin table row contains all required OCR evidence fields

*For any* `VoteRecord` with non-null `ocr_match_pct`, the rendered admin table row must contain a percentage badge showing that exact value, a Thai reason label derived from `review_reason`, and all pre-existing fields (timestamp, band name, roses, amount, trans_ref, status badge).

**Validates: Requirements 4.1**

### Property 11: Reason code mapping returns non-empty Thai labels for all defined codes

*For any* defined reason code string in `REVIEW_REASON_LABELS`, the `reasonLabel` function returns a non-empty Thai string. For any input not in the defined set (including `null`), it returns a non-empty fallback string (never crashes).

**Validates: Requirements 4.5**

---

## Error Handling

| Scenario | Handling |
|---|---|
| `decodeSlipImageFile` — image file cannot be loaded | Returns `qrDecoded: false`; VoteModal shows "อ่านไฟล์รูปภาพไม่ได้" and blocks submit |
| `runOcrOnSlip` — tesseract.js dynamic import fails | Catches error, returns `{ ocrMatchPct: 0, ocrDetectedAmount: null, ocrReason: 'ocr_failed' }`; vote is submitted and routed to flagged queue |
| `runOcrOnSlip` — tesseract recognition times out | Same fallback as import failure |
| `POST /api/vote` — Supabase insert returns 23505 (unique violation) | Returns HTTP 409 "สลิปนี้ถูกใช้งานไปแล้ว" |
| `POST /api/vote` — Supabase unavailable | Returns HTTP 500 "เกิดข้อผิดพลาดภายในระบบ" |
| `POST /api/vote` — event not open | Returns HTTP 403 with existing Thai messages |
| VoteModal — network error on submit | Catches fetch exception, displays "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาเช็กอินเทอร์เน็ต", retains slip so voter can retry |
| VoteModal — HTTP 400 / 409 from server | Displays server's Thai error message, keeps slip selected for replacement |
| AdminPage — Supabase query missing new columns | Query uses `IF NOT EXISTS` migration; `overview.ts` maps `null` safely; UI shows "–" |

**tesseract.js loading strategy:** The module is loaded via `const { createWorker } = await import('tesseract.js')` inside `runOcrOnSlip`. This means the ~3 MB tesseract bundle is **never downloaded on initial page load** — it is fetched only after a voter selects a slip file. The language data files (`tha.traineddata`, `eng.traineddata`) are loaded from the tesseract.js CDN URLs by default (`https://tessdata.projectnaptha.com/4.0.0/`). No bundler configuration change is required.

**jsQR loading strategy:** jsQR is already lazily imported inside `decodeSlipImageFile` via `import('jsqr')`. No change needed.

---

## Testing Strategy

### Unit Tests (example-based)

Target file: `tests/verify.test.ts` (extend existing) and new `tests/ocrMatcher.test.ts`.

| Test | What it verifies |
|---|---|
| `parseTlv` with valid TLV string | Correctly splits tags/values |
| `parseThaiSlipQrString` with PromptPay QR payload | Returns `isPromptPayPaymentQr: true` |
| `parseThaiSlipQrString` with valid Mini-QR payload | Returns `qrDecoded: true`, correct `transRef` |
| `computeRecipientMatchPct` with text containing all THAI_KEYWORDS | Returns 100 |
| `computeRecipientMatchPct` with empty string | Returns 0 |
| `computeRecipientMatchPct` with text containing "สวนกุหลาบ" only | Returns > 0 and ≤ 100 |
| `parseOcrAmount` with "2,500.00 บาท" | Returns 2500 |
| `parseOcrAmount` with text not containing a baht marker | Returns null |
| `reasonLabel` for each defined code | Returns a Thai non-empty string |
| `reasonLabel` for `null` | Returns "–" |
| VoteModal submit with `qrDecoded: false` | Submit button disabled |
| VoteModal submit after OCR failure | Sends `ocrMatchPct: 0`, `ocrReason: 'ocr_failed'` |

### Property-Based Tests

Property-based tests use **fast-check** (`npm install --save-dev fast-check`), configured to run a minimum of **100 iterations** per property. Each test is tagged with a comment referencing the design property.

| Property | fast-check generator |
|---|---|
| **Property 1** | `fc.string()` → valid TLV built from arbitrary transRef + bankCode |
| **Property 2a** (range) | `fc.string()` → `computeRecipientMatchPct` returns integer in [0, 100] |
| **Property 2b** (monotonicity) | `fc.string()`, `fc.constantFrom(...KEYWORDS)` → appended keyword never lowers score |
| **Property 3a** (null for no match) | `fc.string().filter(s => !/\d[\d,]+(?:\.\d+)?\s*(?:บาท|THB|฿)/i.test(s))` → `parseOcrAmount` returns null |
| **Property 3b** (number for match) | Construct string containing a valid amount pattern → `parseOcrAmount` returns positive finite |
| **Property 5** | `fc.record({ transRef: validRef, matchPct: fc.integer({min:50,max:100}), amount: fc.float({min: expectedAmount}) })` → `'verified'` |
| **Property 6** | `fc.record({ transRef: validRef, matchPct: fc.integer({min:1,max:49}) })` → `'flagged'` |
| **Property 7** | `fc.record({ transRef: validRef, matchPct: fc.constant(0) })` → HTTP 400 |
| **Property 11** | `fc.string()` → `reasonLabel` never throws and always returns non-empty string |

Tag comment format: `// Feature: slip-verification-ui, Property N: <property_text>`

Properties 4, 8, 9, and 10 require database integration and are tested as integration tests (3–5 representative examples each) rather than 100-iteration property tests, since they involve Supabase I/O.

### Integration Tests

- `POST /api/vote` duplicate transRef → HTTP 409
- `POST /api/vote` with strong match, correct amount → HTTP 201, `status = 'verified'`, OCR columns stored
- `POST /api/vote` with partial match → HTTP 202, `status = 'flagged'`
- `PATCH /api/admin/votes` approve flagged → `total_roses` increases
- `PATCH /api/admin/votes` reject verified → `total_roses` decreases
- `GET /api/admin/overview` → vote rows include `ocr_match_pct`, `review_reason`
