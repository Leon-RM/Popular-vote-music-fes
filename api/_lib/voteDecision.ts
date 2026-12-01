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

export const EXPECTED_RECEIVER_DIAGNOSTIC = 'Student Council/Suankularb/Siriroj/7573';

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
  /** Bounded recipient candidate extracted from the OCR text */
  ocrReceiverName?: string | null;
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

export function receiverNameMatchesExpected(name: string | null | undefined): boolean {
  if (!name) return false;
  const normalize = (value: string) =>
    value
      .toLowerCase()
      .replace(/[\u0E47-\u0E4E]/g, '')
      .replace(/[.,…\-_'"()[\]{}:;/\\|!?•*]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const normalized = normalize(name);
  if (['ศิริโรจน์', 'siriroj', 'panit', '7573'].some((signal) => normalized.includes(normalize(signal)))) {
    return true;
  }
  const organizationSignals = ['คณะกรรมการนักเรียน', 'student council', 'สวนกุหลาบ', 'suankularb'];
  return organizationSignals.filter((signal) => normalized.includes(normalize(signal))).length >= 2;
}

/**
 * Decides the vote outcome from server-side inputs.
 *
 * Decision rules (3-tier continuous bands with no gaps):
 * 1. 0–50%: rejected_no_match (immediate rejection)
 * 2. 51–69%: flagged (manual review required)
 * 3. 70–100%: verified (auto-approve when receiver matches AND amount >= expected)
 *
 * Amount validation: If amount is null or < expected at 70%+ tier, route to flagged instead.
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
    ocrReceiverName,
  } = input;

  let outcome: VoteOutcome;
  let reviewReason: string;
  const receiverNameMatched = receiverNameMatchesExpected(ocrReceiverName);
  const receiverNameMismatch = Boolean(ocrReceiverName) && !receiverNameMatched;

  // Tier 1: 0–50% match → Reject immediately
  if (ocrFailed || ocrMatchPct <= 50) {
    outcome = 'rejected_no_match';
    reviewReason = ocrFailed
      ? 'ocr_failed'
      : receiverNameMismatch || input.ocrRecipientMismatch
        ? 'no_match'
        : 'partial_match';
    return { outcome, reviewReason };
  }

  // Reference mismatch check (applies to all tiers 51%+)
  if (
    serverTransRef.length > 0 &&
    clientTransRef.length > 0 &&
    serverTransRef !== clientTransRef
  ) {
    outcome = 'flagged';
    reviewReason = 'ref_mismatch';
    return { outcome, reviewReason };
  }

  // Amount source mismatch check (OCR and QR disagree)
  if (amountSourceMismatch) {
    outcome = 'flagged';
    reviewReason = 'amount_mismatch';
    return { outcome, reviewReason };
  }

  // Tier 3: 70–100% match → Auto-approve when receiver matches AND amount is valid
  if (ocrMatchPct >= 70) {
    if (!receiverNameMatched) {
      // High match % but receiver name doesn't match expected → flag for review
      outcome = 'flagged';
      reviewReason = receiverNameMismatch ? 'recipient_mismatch' : 'recipient_unconfirmed';
      return { outcome, reviewReason };
    }

    // Amount validation at 70%+ tier
    if (ocrDetectedAmount === null) {
      // Amount unreadable at high confidence → flag for review (manual verification needed)
      outcome = 'flagged';
      reviewReason = 'amount_null';
      return { outcome, reviewReason };
    }

    if (Math.round(ocrDetectedAmount * 100) < Math.round(expectedAmount * 100)) {
      // Amount too low at high confidence → flag for review (possible underpayment)
      outcome = 'flagged';
      reviewReason = 'amount_low';
      return { outcome, reviewReason };
    }

    // All checks passed: 70%+ match, receiver confirmed, amount >= expected → AUTO-APPROVE
    outcome = 'verified';
    reviewReason = 'ocr_verified';
    return { outcome, reviewReason };
  }

  // Tier 2: 51–69% match → Flag for manual review
  outcome = 'flagged';
  reviewReason = receiverNameMismatch ? 'recipient_mismatch' : 'partial_match';
  return { outcome, reviewReason };
}
