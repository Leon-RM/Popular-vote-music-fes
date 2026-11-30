# Implementation Plan: slip-verification-ui

## Overview

Implement a three-layer slip verification pipeline (client QR decode → client OCR → server decision rules), OCR-evidence admin moderation UI, and the requested visual changes (AudiencePage two-column grid, StagePage simplification, VoteModal rose icon enlargement). The stack is React 19 + TypeScript + Vite + Tailwind, Vercel serverless API, and Supabase PostgreSQL. All new pure logic goes into `src/lib/ocrMatcher.ts` (keyword scoring, amount parsing, distinctive-keyword check); `src/lib/slipParser.ts` gains the tesseract.js OCR runner; `api/vote.ts` gains the server-side decision tree; `api/admin/overview.ts`, `src/types.ts`, and `src/pages/AdminPage.tsx` carry the OCR evidence columns through to the UI.

## Tasks

- [x] 1. Database migration and shared types
  - [x] 1.1 Update `supabase/schema.sql` with OCR evidence columns and refresh test data
    - Verify the `ALTER TABLE public.votes ADD COLUMN IF NOT EXISTS ocr_match_pct integer / ocr_detected_amount numeric / review_reason text` statements are present and complete
    - Update `supabase/seed.sql` so seeded votes carry sample `ocr_match_pct`, `ocr_detected_amount`, and `review_reason` values (including a NULL-column cash-booth row)
    - _Requirements: 3.8_

  - [x] 1.2 Extend `VoteRecord` in `src/types.ts`
    - Add `ocr_match_pct: number | null`, `ocr_detected_amount: number | null`, `review_reason: string | null` to the `VoteRecord` interface
    - Add the exported `OcrReason` union type (`'ocr_verified' | 'partial_match' | 'no_match' | 'amount_low' | 'amount_null' | 'ocr_failed' | 'promptpay_qr' | 'no_qr' | 'ref_mismatch' | 'cash_booth'`)
    - _Requirements: 3.8, 4.1_

- [x] 2. Pure OCR matcher library
  - [x] 2.1 Create `src/lib/ocrMatcher.ts` with keyword scoring
    - Define `THAI_KEYWORDS`, `ENGLISH_KEYWORDS`, and `DISTINCTIVE_KEYWORDS` constant arrays per the design
    - Implement `computeRecipientMatchPct(ocrText: string): number` — case-insensitive substring matching, result clamped to [0, 100]
    - Implement `hasDistinctiveKeyword(ocrText: string): boolean`
    - _Requirements: 2.3_

  - [x] 2.2 Implement amount parsing in `src/lib/ocrMatcher.ts`
    - Implement `parseOcrAmount(ocrText: string): number | null` using the Thai baht regex; return null when unparseable; never fall back to the QR-decoded amount
    - _Requirements: 2.4_

  - [ ]* 2.3 Write fast-check property tests for the scorer
    - **Property 2: Recipient scorer always returns a value in [0, 100]**
    - **Validates: Requirements 2.3**
    - Install `fast-check` as a dev dependency; create `tests/ocrMatcher.test.ts` with generators per the design (range + monotonicity), 100 iterations each

  - [ ]* 2.4 Write fast-check property tests for the amount parser
    - **Property 3: Amount parser returns null for text without a baht pattern**
    - **Validates: Requirements 2.4**
    - No-match (returns null) and valid-pattern (returns positive finite) generators

- [x] 3. Slip OCR runner
  - [x] 3.1 Add `runOcrOnSlip` to `src/lib/slipParser.ts`
    - Lazy-load tesseract.js via `const { createWorker } = await import('tesseract.js')` inside the function; run `tha`+`eng` recognition on the slip File
    - Compose results using `computeRecipientMatchPct` and `parseOcrAmount` from `../lib/ocrMatcher` (or same-module export per design)
    - Export the `OcrSlipResult` interface; never throw — catch all failures and return `{ ocrMatchPct: 0, ocrDetectedAmount: null, ocrReason: 'ocr_failed' }`
    - _Requirements: 2.1, 2.2, 2.6_

  - [ ]* 3.2 Write unit tests for the OCR runner and slipParser
    - **Property 1: Mini-QR field extraction round-trip**
    - **Validates: Requirements 1.5**
    - Example-based tests: `parseThaiSlipQrString` with PromptPay QR, valid Mini-QR; `runOcrOnSlip` fallback when tesseract import fails (mock the dynamic import)

- [x] 4. Server decision tree
  - [x] 4.1 Extract a pure decision function in `api/_lib/slipVerify.ts` or a new `api/_lib/voteDecision.ts`
    - Implement `decideVoteOutcome({ ocrMatchPct, ocrDetectedAmount, serverTransRef, clientTransRef, expectedAmount })` returning `{ outcome: 'verified' | 'flagged' | 'rejected_amount' | 'rejected_no_match', reviewReason }`
    - Server derives transRef independently via `parseThaiSlipPayload`; prefer server-parsed ref; set `review_reason: 'ref_mismatch'` when server and client refs disagree
    - Strong match (≥ 50) + distinctive + amount ≥ expected → verified; strong match + amount < expected → 400; matchPct 0 → 400; everything else (partial 1–49, amount null, OCR failed) → flagged; never auto-verify when amount is null
    - _Requirements: 3.1, 3.4, 3.5, 3.6, 3.7_

  - [x] 4.2 Rework `POST /api/vote` in `api/vote.ts`
    - Accept new body fields `ocrMatchPct`, `ocrDetectedAmount`, `ocrReason`; sanitize (clamp 0–100, positive number or null)
    - Check duplicate `trans_ref` (status ≠ rejected) BEFORE insert; return HTTP 409 "สลิปนี้ถูกใช้งานไปแล้ว"
    - Call the decision function; insert verified votes (HTTP 201) or flagged votes (HTTP 202) with `ocr_match_pct`, `ocr_detected_amount`, and the server-computed `review_reason`
    - On no-match / amount-low outcomes return HTTP 400 "ชื่อบัญชีปลายทางหรือยอดเงินไม่ตรงกับบัญชีรับโหวต กรุณาตรวจสอบสลิปอีกครั้ง" and insert nothing
    - Keep the 403 event-status checks and flagged fallback-ref insert path for unreadable QR
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8_

  - [ ]* 4.3 Write property tests for the decision function
    - **Property 5: Auto-verify decision correctness**
    - **Validates: Requirements 3.4, 3.7**
    - **Property 6: Partial-match and ambiguous payloads are always flagged**
    - **Validates: Requirements 3.5**
    - **Property 7: Zero-match payloads with valid ref are rejected with 400**
    - **Validates: Requirements 3.6**
    - fast-check generators per the design (matchPct 50–100 / 1–49 / constant 0)

- [ ] 5. Admin API surface
  - [ ] 5.1 Update `api/admin/overview.ts` votes query and mapper
    - Select `ocr_match_pct, ocr_detected_amount, review_reason` in the votes query; pass through to the response mapper
    - _Requirements: 4.1_

  - [ ]* 5.2 Write integration tests for the admin overview response
    - **Property 8: OCR fields are stored for every inserted vote** (representative examples)
    - **Validates: Requirements 3.8**
    - Assert vote rows include `ocr_match_pct` and `review_reason` after a POST /api/vote

- [ ] 6. VoteModal client pipeline and feedback
  - [ ] 6.1 Wire OCR into `src/components/VoteModal.tsx`
    - Add `ocrResult` / `runningOcr` state; after QR decode succeeds, run `runOcrOnSlip(file, amountThb)` with a Thai progress indicator and disabled submit button
    - QR-missing rejection: show "ไม่พบ QR Code บนสลิป กรุณาอัปโหลดรูปสลิปโอนเงินเต็มใบที่เห็น QR Code ชัดเจน" and block submit; PromptPay_QR warning per the design
    - Submit body includes `ocrMatchPct`, `ocrDetectedAmount`, `ocrReason` per the design; on OCR crash submit with `ocrMatchPct: 0`, `ocrReason: 'ocr_failed'`
    - Success / flagged / 400 / 409 / network feedback per Requirement 8; keep the selected slip on 400/409 so it can be replaced
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 2.1, 2.2, 2.5, 2.6, 8.1, 8.2, 8.3, 8.4_

  - [ ] 6.2 Enlarge VoteModal rose icons
    - Header badge rose: `size={10}` → `size={28}`; submit-button rose: `size={18}` → `size={24}`; verify no horizontal scrolling at 360px viewport (modal stays `max-w-md`)
    - _Requirements: 7.1, 7.2_

- [ ] 7. AdminPage OCR evidence UI
  - [ ] 7.1 Add OCR badge and reason columns to `src/pages/AdminPage.tsx`
    - Implement `renderOcrBadge(pct)` (green ≥ 50, yellow 1–49, pink 0, dash for null) and the `REVIEW_REASON_LABELS` Thai map with `reasonLabel()` fallback
    - Add คะแนนOCR and เหตุผล columns to the vote table; keep อนุมัติ/ยกเลิก flow (DB trigger recalculates totals)
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5_

  - [ ]* 7.2 Write unit tests for reason labels and badge rendering
    - **Property 11: Reason code mapping returns non-empty Thai labels for all defined codes**
    - **Validates: Requirements 4.5**
    - fast-check `fc.string()` → `reasonLabel` never throws, always non-empty; null → "–"

- [ ] 8. Audience and Stage page visual changes
  - [ ] 8.1 Redesign `src/pages/AudiencePage.tsx` band grid
    - Change band-card container to `grid grid-cols-2 gap-2.5` for open and closed states (no single-column fallback at any width ≥ 360px); enlarge rose icon from 14px to 18px in band cards; verify WCAG AA contrast via `var(--ink)` / `var(--pink)`
    - _Requirements: 5.1, 5.2, 5.3, 5.4_

  - [ ] 8.2 Simplify `src/pages/StagePage.tsx` band rows
    - Remove the power/progress bar element and the rank block; keep image + name + animated counter with 2.5s polling; accent strip uses hardcoded `#5BC8F5`, not barColor
    - _Requirements: 6.1, 6.2, 6.3, 6.4_

- [ ] 9. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 10. Wiring and end-to-end verification
  - [ ] 10.1 Verify full pipeline integration
    - Confirm every code path is wired: VoteModal → slipParser OCR → POST /api/vote decision tree → overview columns → AdminPage badges; run the full test suite (`npm test`) and a production build (`npm run build`)
    - _Requirements: 1.5, 2.5, 3.4, 3.5, 4.1_

  - [ ]* 10.2 Write integration tests for moderation flows
    - **Property 9: Flagged roses do not count until approved** (representative examples)
    - **Validates: Requirements 3.9**
    - **Property 10: Admin table row contains all required OCR evidence fields** (representative examples)
    - **Validates: Requirements 4.1**
    - Duplicate transRef → 409; approve flagged → total_roses increases; reject verified → decreases; Property 4 (duplicate rejection) as integration example

## Notes

- Tasks marked with `*` are optional and can be skipped for faster MVP
- Each task references specific requirements for traceability
- `review_reason` written to the DB is always the server-computed code; the client `ocrReason` is diagnostic only
- Properties 4, 8, 9, 10 are integration-tested (3–5 examples each) since they hit Supabase; the rest are fast-check property tests
- The `supabase/schema.sql` ALTER statements already exist; task 1.1 verifies completeness and updates seed data

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "2.1", "2.2", "8.1", "8.2"] },
    { "id": 1, "tasks": ["2.3", "2.4", "3.1", "4.1", "6.2"] },
    { "id": 2, "tasks": ["3.2", "4.2", "6.1"] },
    { "id": 3, "tasks": ["4.3", "5.1"] },
    { "id": 4, "tasks": ["5.2", "7.1"] },
    { "id": 5, "tasks": ["7.2"] },
    { "id": 6, "tasks": ["9"] },
    { "id": 7, "tasks": ["10.1"] },
    { "id": 8, "tasks": ["10.2"] }
  ]
}
```
