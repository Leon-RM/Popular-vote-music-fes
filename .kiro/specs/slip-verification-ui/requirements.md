# Requirements Document

## Introduction

This feature upgrades the Popular Vote Music Festival voting app with a multi-layer transfer-slip verification pipeline. Audience members upload a payment slip when sending roses to a band; the system then (1) requires a machine-readable QR code on the slip, (2) runs client-side OCR (Thai + English) to verify the recipient account and transferred amount, and (3) applies server-side decision rules that auto-verify strong matches, queue ambiguous slips for admin review, and reject clear mismatches. The admin moderation UI is extended to show OCR match evidence, and the audience, stage, and voting-modal screens receive the requested visual improvements.

## Glossary

- **System**: The Popular Vote Music Festival voting application, consisting of the React frontend, the Vercel serverless API, and the Supabase database.
- **AudiencePage**: The main public page where voters view band rankings and submit votes.
- **VoteModal**: The modal component in which a voter selects a rose quantity, scans the PromptPay QR, and uploads the transfer slip.
- **StagePage**: The projection scoreboard page used by the AV team, protected by a passcode.
- **AdminPage**: The admin panel (`/admin`) for event control, vote moderation, and band management.
- **Slip**: A screenshot or photo of a bank/mobile-banking transfer confirmation containing a Mini-QR code and printed recipient/amount details.
- **Mini-QR**: The machine-readable QR code printed on Thai bank transfer slips, encoding an ITMX/BOT TLV payload with a transaction reference.
- **TransRef**: The transaction reference string (at least 6 characters) extracted from the Mini-QR payload (nested tag 02), unique per transfer.
- **RawPayload**: The full TLV string decoded from the Mini-QR, sent to the server for re-verification.
- **PromptPay_QR**: A PromptPay receive-money QR (starts with `000201`, has tag 29/30). A voter photographing the receive QR instead of paying is not a valid slip.
- **OCR**: Optical character recognition performed in the browser with tesseract.js using the Thai and English language models (`tha`+`eng`).
- **RecipientMatchPct**: A 0–100 score of how well the OCR text of the slip matches the official receiving-account identity keywords and account digits.
- **OcrDetectedAmount**: The transfer amount in THB parsed from the slip OCR text.
- **ExpectedAmountThb**: The required payment amount, computed as `roses × 5` THB.
- **Verified_Vote**: A vote whose status is `verified`; only verified votes count toward a band's `total_roses`.
- **Flagged_Vote**: A vote whose status is `flagged`; saved and displayed in the admin panel for human approval or rejection.
- **Rejected_Vote**: A vote whose status is `rejected`; excluded from all totals.
- **Strong_Match**: A recipient match at or above 50 percent.
- **Partial_Match**: A recipient match between 1 and 49 percent inclusive.

## Requirements

### Requirement 1: Mandatory QR Code Detection on Slip Upload

**User Story:** As an event organizer, I want every submitted slip to contain a readable QR code, so that transaction references can be uniquely verified and duplicate slips are blocked.

#### Acceptance Criteria

1. WHEN a voter selects a slip image in the VoteModal, THE System SHALL run jsQR detection over the full image and a bottom-half crop at higher resolution before OCR begins.
2. IF jsQR finds no QR code on the uploaded image, THEN THE System SHALL reject the upload immediately and display the message "ไม่พบ QR Code บนสลิป กรุณาอัปโหลดรูปสลิปโอนเงินเต็มใบที่เห็น QR Code ชัดเจน" in Thai.
3. WHEN the uploaded image is rejected for a missing QR code, THE System SHALL block the submit button and shall not send any request to POST /api/vote.
4. IF the decoded QR is a PromptPay_QR rather than a transfer-slip Mini-QR, THEN THE VoteModal SHALL show a Thai warning that this is the receive-money QR and the entry will be sent for staff review.
5. WHEN a valid Mini-QR is decoded, THE System SHALL extract TransRef, bank code, and decoded amount, and SHALL proceed to OCR.

### Requirement 2: Client-Side OCR Verification of Recipient and Amount

**User Story:** As an event organizer, I want the browser to read the recipient name and amount from the slip, so that wrong-account or wrong-amount slips are caught before reaching the server.

#### Acceptance Criteria

1. WHEN a slip passes QR detection, THE VoteModal SHALL run tesseract.js OCR on the slip image with the `tha` and `eng` language models.
2. WHILE OCR is running, THE VoteModal SHALL show a Thai progress indicator and SHALL disable the submit button.
3. THE OCR matcher SHALL compute RecipientMatchPct in the range 0–100 by matching, case-insensitively, the Thai keywords "คณะกรรมการนักเรียน", "สวนกุหลาบ", "ธนบุรี", "ศิริโรจน์" and account digits "7573", and the English keywords "student council", "siriroj", "panit", "suankularb", "thonburi" against the OCR text.
4. THE OCR matcher SHALL parse OcrDetectedAmount from the OCR text by extracting the Thai baht amount nearest the transfer-amount keywords; IF the OCR text yields no parseable amount, THEN OcrDetectedAmount SHALL remain null and SHALL NOT fall back to the QR-decoded amount.
5. WHEN OCR and QR extraction complete, THE VoteModal SHALL send `{ bandId, roses, amountThb, transRef, rawPayload, ocrMatchPct, ocrDetectedAmount, ocrReason }` to POST /api/vote.
6. IF the OCR library fails to load or crashes, THEN THE VoteModal SHALL submit the vote with ocrMatchPct of 0, an ocrReason indicating OCR failure, and the QR-derived values, so the entry is routed to admin review rather than lost.

### Requirement 3: Server-Side Verification Decision Rules

**User Story:** As an event organizer, I want the server to make the final accept/review/reject decision from independent evidence, so that a tampered client cannot inflate scores.

#### Acceptance Criteria

1. WHEN POST /api/vote receives a request, THE System SHALL re-parse RawPayload server-side with the Thai slip TLV parser and SHALL derive the server-side TransRef independently of the client-supplied value.
2. IF the server-derived or client-supplied TransRef already exists in the votes table, THEN THE System SHALL return HTTP 409 with the Thai message "สลิปนี้ถูกใช้งานไปแล้ว" and SHALL insert nothing.
3. WHEN the event effective status is `waiting` or `closed`, THE System SHALL reject the vote with HTTP 403 and the existing Thai status messages.
4. WHEN the vote has a valid TransRef AND RecipientMatchPct ≥ 50 AND at least one distinctive keyword matched (siriroj, panit, ศิริโรจน์, 7573, student council, คณะกรรมการนักเรียน, or สวนกุหลาบ) AND OcrDetectedAmount is parsed and ≥ ExpectedAmountThb, THE System SHALL insert the vote with status `verified` and SHALL return HTTP 201 with a Thai success message.
5. WHEN the vote has a valid TransRef AND a Partial_Match (RecipientMatchPct 1–49) OR the OCR outcome is ambiguous (OCR failure, OcrDetectedAmount null or unparseable, or ref mismatch), THE System SHALL insert the vote with status `flagged` and SHALL return HTTP 202 with a Thai message stating the entry was sent for staff review. THE System SHALL NOT auto-verify when OcrDetectedAmount is null or unparseable, even if RecipientMatchPct is ≥ 50.
6. IF the vote has a valid TransRef AND RecipientMatchPct of 0 AND no recipient keyword matched, THEN THE System SHALL return HTTP 400 with the Thai message "ชื่อบัญชีปลายทางหรือยอดเงินไม่ตรงกับบัญชีรับโหวต กรุณาตรวจสอบสลิปอีกครั้ง" and SHALL insert nothing.
7. IF the vote has a valid TransRef AND a Strong_Match but OcrDetectedAmount is less than ExpectedAmountThb, THEN THE System SHALL return HTTP 400 with the same Thai mismatch message as criterion 6.
8. WHEN a vote is inserted as `verified` or `flagged`, THE System SHALL store ocrMatchPct in the `ocr_match_pct` column, OcrDetectedAmount in `ocr_detected_amount`, and a machine-readable reason code in `review_reason`.
9. WHILE a flagged vote is pending admin review, THE System SHALL exclude its roses from the band's `total_roses`; the roses SHALL be added to `total_roses` only after an admin explicitly clicks อนุมัติ, which sets the vote status to `verified`.

### Requirement 4: Admin Moderation UI with OCR Evidence

**User Story:** As an admin, I want to see the OCR match evidence for every vote, so that I can quickly approve or reject flagged slips.

#### Acceptance Criteria

1. WHEN the AdminPage loads the vote table, THE System SHALL display for each vote: timestamp, band name, roses and THB amount, trans_ref, status badge (ยืนยันแล้ว / รอตรวจสอบ / ยกเลิก), a match-percent badge derived from `ocr_match_pct`, and a Thai reason label derived from `review_reason`.
2. WHEN an admin clicks อนุมัติ on a flagged vote, THE System SHALL set the vote status to `verified` and SHALL recalculate the band's `total_roses` from verified votes only.
3. WHEN an admin clicks ยกเลิก on any non-rejected vote, THE System SHALL set the vote status to `rejected` and SHALL recalculate the band's `total_roses` from verified votes only.
4. WHEN a vote has `ocr_match_pct` of null (for example a cash-booth entry), THE AdminPage SHALL display a dash instead of a percentage.
5. THE System SHALL map each stored reason code to a human-readable Thai label in the AdminPage (for example: QR ไม่ชัด, ชื่อตรงบางส่วน, OCR อ่านไม่ได้, PromptPay_QR, ยอดเงินไม่ตรง).

### Requirement 5: Audience Page Band Grid Redesign

**User Story:** As an audience member, I want a compact two-column band grid with clearly visible rose counts, so that the page is readable on a phone during the event.

#### Acceptance Criteria

1. WHILE the event status is `open` or `closed`, THE AudiencePage SHALL display the band cards in a grid of exactly two columns (grid-cols-2) on ALL viewports at or above 360px wide, including mobile phones.
2. THE AudiencePage band grid SHALL show each band's image, name, and rose count with a rose icon rendered larger than the current 14-pixel icon.
3. THE AudiencePage SHALL meet WCAG AA contrast for band name and rose-count text against their card backgrounds in both light and dark themes.
4. THE band grid SHALL maintain two columns at all supported viewport widths (360px and above); no single-column fallback shall be used.

### Requirement 6: Stage Page Simplification

**User Story:** As an AV operator, I want the stage scoreboard to show only band profile images and names, so that the projection is clean and readable from a distance.

#### Acceptance Criteria

1. THE StagePage SHALL remove the horizontal power/progress bars from the band rows.
2. THE StagePage SHALL remove the ranked list blocks, rank number badges, and any left-side list elements from the band display.
3. THE StagePage SHALL display for each band a profile image and band name with an outline treatment that matches the web visual style (pixel border consistent with the site theme).
4. WHILE bands' rose totals change, THE StagePage SHALL retain the animated rose counter and live polling every 2.5 seconds.

### Requirement 7: Voting Modal Rose Icon Enlargement

**User Story:** As an audience member, I want a larger rose icon in the voting modal, so that the rose-sending action feels prominent.

#### Acceptance Criteria

1. THE VoteModal SHALL render its primary rose icon (header badge and submit button) at a size larger than the current 10–18 pixel range, sized so it remains the visually dominant icon in the modal.
2. THE enlarged rose icon SHALL not change the modal's maximum width or cause horizontal scrolling at a 360-pixel viewport width.

### Requirement 8: Slip Verification Result Feedback

**User Story:** As an audience member, I want clear Thai feedback after submitting my slip, so that I know whether my roses were counted or need staff review.

#### Acceptance Criteria

1. WHEN the server returns status `verified`, THE VoteModal SHALL display a Thai success card with the rose count and band name.
2. WHEN the server returns status `flagged` (HTTP 202), THE VoteModal SHALL display a Thai notice stating the entry was sent to staff for review.
3. WHEN the server returns HTTP 400 or 409, THE VoteModal SHALL display the server's Thai error message and SHALL keep the selected slip so the voter can replace it without restarting the flow.
4. WHEN the server returns a network error, THE VoteModal SHALL display a Thai connectivity message and SHALL allow resubmission.
