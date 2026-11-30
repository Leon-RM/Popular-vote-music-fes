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
  | 'rejected_amount'
  | 'rejected_no_match';

export interface VoteDecisionInput {
  /** Keyword match score 0–100, already clamped by the caller */
  ocrMatchPct: number;
  /** Amount parsed from OCR text; null means unparseable */
  ocrDetectedAmount: number | null;
  /** True when client OCR crashed or returned unreadable/empty text */
  ocrFailed?: boolean;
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
 * 1. ocrMatchPct === 0  →  rejected_no_match  ("no_match")
 * 2. Strong match (≥ 50):
 *    a. ocrDetectedAmount ≥ expectedAmount − 0.01  →  verified  ("ocr_verified")
 *    b. ocrDetectedAmount <  expectedAmount − 0.01  →  rejected_amount  ("amount_low")
 *    c. ocrDetectedAmount === null                  →  flagged  ("amount_null")
 * 3. Partial match (1–49)  →  flagged  ("partial_match")
 *
 * Additionally: when both serverTransRef and clientTransRef are non-empty and
 * disagree, the reviewReason is overridden to "ref_mismatch" (outcome unchanged).
 */
export function decideVoteOutcome(input: VoteDecisionInput): VoteDecisionResult {
  const { ocrMatchPct, ocrDetectedAmount, ocrFailed, serverTransRef, clientTransRef, expectedAmount } = input;

  let outcome: VoteOutcome;
  let reviewReason: string;

  if (ocrFailed) {
    // OCR crashed or returned unreadable text — flag for human review
    outcome = 'flagged';
    reviewReason = 'ocr_failed';
  } else if (ocrMatchPct === 0) {
    // Rule 1: zero match → always rejected
    outcome = 'rejected_no_match';
    reviewReason = 'no_match';
  } else if (ocrMatchPct >= 50) {
    // Rule 2: strong match — decision depends on the OCR-detected amount
    if (ocrDetectedAmount === null) {
      // 2c: amount unreadable
      outcome = 'flagged';
      reviewReason = 'amount_null';
    } else if (ocrDetectedAmount >= expectedAmount - 0.01) {
      // 2a: amount OK
      outcome = 'verified';
      reviewReason = 'ocr_verified';
    } else {
      // 2b: amount too low
      outcome = 'rejected_amount';
      reviewReason = 'amount_low';
    }
  } else {
    // Rule 3: partial match (1–49)
    outcome = 'flagged';
    reviewReason = 'partial_match';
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
