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
  /** Amount parsed from OCR text; null means unparseable */
  ocrDetectedAmount: number | null;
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
 * 1. Readable OCR explicitly identifying a different recipient → rejected_no_match ("no_match")
 * 2. Unreadable/partial OCR or amount uncertainty → flagged for admin review
 * 3. Strong recipient match (≥ 50):
 *    a. ocrDetectedAmount ≥ expectedAmount − 0.01 → verified ("ocr_verified")
 *    b. otherwise → flagged for admin review
 *
 * Uncertain OCR is sent for admin review; only a clearly detected mismatch is rejected.
 * Additionally: when both serverTransRef and clientTransRef are non-empty and
 * disagree, the reviewReason is overridden to "ref_mismatch" (outcome unchanged).
 */
export function decideVoteOutcome(input: VoteDecisionInput): VoteDecisionResult {
  const {
    ocrMatchPct,
    ocrDetectedAmount,
    ocrFailed,
    ocrRecipientMismatch,
    serverTransRef,
    clientTransRef,
    expectedAmount,
  } = input;

  let outcome: VoteOutcome;
  let reviewReason: string;

  if (!ocrFailed && ocrRecipientMismatch) {
    // Missing a keyword alone is not proof of a mismatch; require recipient-field evidence.
    outcome = 'rejected_no_match';
    reviewReason = 'no_match';
  } else if (ocrFailed || ocrMatchPct < 50) {
    // Mobile OCR can be incomplete; uncertain recipient matches need human review.
    outcome = 'flagged';
    reviewReason = ocrFailed ? 'ocr_failed' : 'partial_match';
  } else if (ocrDetectedAmount === null) {
    // The recipient matches, but the amount needs human review.
    outcome = 'flagged';
    reviewReason = 'amount_null';
  } else if (ocrDetectedAmount >= expectedAmount - 0.01) {
    outcome = 'verified';
    reviewReason = 'ocr_verified';
  } else {
    // An amount discrepancy is reviewable and must not hard-reject a valid transfer slip.
    outcome = 'flagged';
    reviewReason = 'amount_low';
  }

  // Ref-mismatch override: applies when both refs are present and disagree.
  // The outcome (verified / flagged / rejected) is not changed — only the
  // reason code is updated so admins can see the discrepancy.
  if (
    serverTransRef.length > 0 &&
    clientTransRef.length > 0 &&
    serverTransRef !== clientTransRef
  ) {
    reviewReason = 'ref_mismatch';
  }

  return { outcome, reviewReason };
}
