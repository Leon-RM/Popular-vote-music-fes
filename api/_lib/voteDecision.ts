/**
 * Pure server-side vote decision function.
 * No I/O, no Supabase, no HTTP — fully unit-testable.
 *
 * The client-supplied `ocrReason` string MUST NEVER be passed into this function;
 * all outcomes are derived solely from the numeric/structural inputs below.
 */

export type VoteOutcome =
  | 'verified'
  | 'flagged'
  | 'rejected_no_match';

export interface VoteDecisionInput {
  /** Keyword match score 0–100, already clamped by the caller */
  ocrMatchPct: number;
  /** Best available amount from OCR or parsed QR; null means unparseable */
  ocrDetectedAmount: number | null;
  /** OCR and QR amount fields disagree beyond the accepted rounding tolerance */
  amountSourceMismatch?: boolean;
  /** True when client OCR crashed or returned unreadable/empty text */
  ocrFailed?: boolean;
  /** True only when readable OCR found a recipient field with no configured-name match */
  ocrRecipientMismatch?: boolean;
  /** Transaction reference parsed server-side from the TLV payload */
  serverTransRef: string;
  /** Transaction reference supplied by the client */
  clientTransRef: string;
  /** Expected payment amount in THB (roses × 5) */
  expectedAmount: number;
}

export interface VoteDecisionResult {
  outcome: VoteOutcome;
  /** Machine-readable reason code written to votes.review_reason */
  reviewReason: string;
}

/**
 * Decides the vote outcome from server-side inputs.
 *
 * Decision rules (in priority order):
 * 1. Match scores 0–50 → rejected_no_match
 * 2. Scores 51–69, reference/amount conflicts, or amount uncertainty → flagged
 * 3. Scores 70–100 with an exact amount and consistent reference → verified
 *
 * A reference or amount conflict prevents automatic approval and enters review.
 */
export function decideVoteOutcome(input: VoteDecisionInput): VoteDecisionResult {
  const {
    ocrMatchPct,
    ocrDetectedAmount,
    ocrFailed,
    amountSourceMismatch,
    serverTransRef,
    clientTransRef,
    expectedAmount,
  } = input;

  let outcome: VoteOutcome;
  let reviewReason: string;

  if (ocrFailed || ocrMatchPct <= 50) {
    outcome = 'rejected_no_match';
    reviewReason = ocrFailed ? 'ocr_failed' : input.ocrRecipientMismatch ? 'no_match' : 'partial_match';
  } else if (
    serverTransRef.length > 0 &&
    clientTransRef.length > 0 &&
    serverTransRef !== clientTransRef
  ) {
    outcome = 'flagged';
    reviewReason = 'ref_mismatch';
  } else if (amountSourceMismatch) {
    outcome = 'flagged';
    reviewReason = 'amount_mismatch';
  } else if (ocrDetectedAmount === null) {
    outcome = 'flagged';
    reviewReason = 'amount_null';
  } else if (Math.round(ocrDetectedAmount * 100) !== Math.round(expectedAmount * 100)) {
    outcome = 'flagged';
    reviewReason = ocrDetectedAmount < expectedAmount ? 'amount_low' : 'amount_mismatch';
  } else if (ocrMatchPct < 70) {
    outcome = 'flagged';
    reviewReason = 'partial_match';
  } else {
    outcome = 'verified';
    reviewReason = 'ocr_verified';
  }

  return { outcome, reviewReason };
}
