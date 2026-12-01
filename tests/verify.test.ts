import assert from 'node:assert/strict';
import test from 'node:test';
import generatePayload from 'promptpay-qr';
import { parseThaiSlipPayload } from '../api/_lib/slipVerify.ts';
import { resolveEffectiveEventStatus } from '../api/_lib/eventStatus.ts';
import { verifyAdminPasscode } from '../api/_lib/auth.ts';
import { decideVoteOutcome } from '../api/_lib/voteDecision.ts';
import {
  AUTO_APPROVE_MATCH_PCT,
  computeRecipientMatchPct,
  extractRecipientName,
  extractSlipProvider,
  extractSlipReference,
  extractSlipTimestamp,
  hasDistinctiveKeyword,
  hasRecipientMismatchEvidence,
  matchesExpectedRecipientName,
  parseOcrAmount,
  parseSlipOcrFields,
  REVIEWABLE_MATCH_PCT,
} from '../src/lib/ocrMatcher.ts';
import {
  isRecipientMatchAutoApprovable,
  isRecipientMatchReviewable,
  parseThaiSlipQrString,
} from '../src/lib/slipParser.ts';
import {
  applyAmountToTemplate,
  buildBillPaymentPayload,
  buildPromptPayPayload,
  crc16Ccitt,
  extractMerchantQrTemplate,
  isBillPaymentId,
  isThaiQrPayload,
  normalizePromptPayReceiverId,
} from '../src/lib/promptpay.ts';

function buildItmxSlipQr(
  bankCode: string,
  transRef: string,
  amount?: string,
  version = '000001',
): string {
  const tlv = (tag: string, val: string) =>
    `${tag}${String(val.length).padStart(2, '0')}${val}`;
  const nested00 = tlv('00', version) + tlv('01', bankCode) + tlv('02', transRef);
  let full = tlv('00', nested00) + tlv('51', 'TH');
  if (amount) {
    full += tlv('54', amount);
  }
  return full + '6304ABCD';
}

test('parseThaiSlipPayload parses valid Thai bank ITMX Mini-QR', () => {
  const sample = buildItmxSlipQr('014', '202611279988776655');
  const serverParsed = parseThaiSlipPayload(sample);
  const clientParsed = parseThaiSlipQrString(sample);

  assert.equal(serverParsed.isValidSlipQr, true);
  assert.equal(serverParsed.isPromptPayPaymentQr, false);
  assert.equal(serverParsed.bankCode, '014');
  assert.equal(serverParsed.provider, 'SCB');
  assert.equal(serverParsed.transRef, '202611279988776655');

  assert.equal(clientParsed.qrDecoded, true);
  assert.equal(clientParsed.transRef, '202611279988776655');
});

test('parseThaiSlipPayload rejects PromptPay payment QR as a transfer slip', () => {
  const promptpayQr = generatePayload('0812345678', { amount: 25 });
  const parsed = parseThaiSlipPayload(promptpayQr);

  assert.equal(parsed.isValidSlipQr, false);
  assert.equal(parsed.isPromptPayPaymentQr, true);
  assert.equal(parsed.transRef, null);
});

test('buildBillPaymentPayload builds valid Tag 30 Thai QR Bill Payment payload with CRC16', () => {
  const billerId = '004999198953464';
  assert.equal(isBillPaymentId(billerId), true);
  assert.equal(isBillPaymentId('0812345678'), false);

  const payload = buildBillPaymentPayload(billerId, 25.0, { ref1: '004999198953464' });

  // Must start with 000201 (EMVCo) and contain Tag 30 with AID A000000677010112
  assert.match(payload, /^000201/);
  assert.match(payload, /30\d\d0016A000000677010112/);
  assert.match(payload, /0115004999198953464/);
  assert.match(payload, /5303764/); // THB
  assert.match(payload, /540525\.00/); // Amount 25.00
  assert.match(payload, /5802TH/); // Thailand

  // Verify CRC16 checksum
  const bodyWithoutCrc = payload.slice(0, -4);
  const actualCrc = payload.slice(-4);
  const expectedCrc = crc16Ccitt(bodyWithoutCrc);
  assert.equal(actualCrc, expectedCrc);

  // Parse with slip decoder -> must be flagged as payment QR, NOT a slip
  const serverParsed = parseThaiSlipPayload(payload);
  const clientParsed = parseThaiSlipQrString(payload);
  assert.equal(serverParsed.isPromptPayPaymentQr, true);
  assert.equal(serverParsed.isValidSlipQr, false);
  assert.equal(clientParsed.isPromptPayPaymentQr, true);
  assert.equal(clientParsed.qrDecoded, false);

  // Template extraction test
  const extracted = extractMerchantQrTemplate(payload);
  assert.notEqual(extracted, null);
  assert.equal(extracted?.billerId, '004999198953464');
  assert.equal(extracted?.ref1, '004999198953464');
  assert.equal(extracted?.type, 'bill_payment');
});

test('buildPromptPayPayload always generates Tag 29 instead of reusing a saved Tag 30 template', () => {
  const tag30Template = buildBillPaymentPayload('004999198953464', 25);
  const localStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: () => JSON.stringify({ receiverId: '004999198953464', rawTemplate: tag30Template }) },
  });

  try {
    const payload = buildPromptPayPayload('0812345678', 25);
    assert.match(payload, /A000000677010111/);
    assert.doesNotMatch(payload, /A000000677010112/);
    assert.match(payload, /540525\.00/);
    assert.throws(() => buildPromptPayPayload('004999198953464', 25), /Bill Payment \(Tag 30\)/);

    for (const receiverId of ['0812345678', '1234567890123', '123456789012345']) {
      const receiverPayload = buildPromptPayPayload(receiverId, 25);
      assert.match(receiverPayload, /A000000677010111/);
      assert.doesNotMatch(receiverPayload, /A000000677010112/);
    }
  } finally {
    if (localStorageDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', localStorageDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  }
});

test('normalizePromptPayReceiverId keeps supported phone, national ID, and e-Wallet forms', () => {
  assert.equal(normalizePromptPayReceiverId('081-234-5678'), '0812345678');
  assert.equal(normalizePromptPayReceiverId('+66 81 234 5678'), '0812345678');
  assert.equal(normalizePromptPayReceiverId('0066812345678'), '0812345678');
  assert.equal(normalizePromptPayReceiverId('1234567890123'), '1234567890123');
  assert.equal(normalizePromptPayReceiverId('123456789012345'), '123456789012345');
  assert.equal(normalizePromptPayReceiverId('12345'), null);
});

test('extractMerchantQrTemplate accepts Tag 29 PromptPay QR (00020101021129390016A000000677...) and injects amount', () => {
  // Typical K+ / PromptPay QR payload starting with Tag 29
  const originalPromptPayQr = generatePayload('0809154926', {});
  assert.equal(isThaiQrPayload(originalPromptPayQr), true);

  const extracted = extractMerchantQrTemplate(originalPromptPayQr);
  assert.notEqual(extracted, null);
  assert.equal(extracted?.type, 'promptpay');
  assert.equal(extracted?.billerId, '0809154926');

  // Dynamic amount injection via applyAmountToTemplate
  const dynamicQr = applyAmountToTemplate(originalPromptPayQr, 25.0);
  assert.match(dynamicQr, /^000201/);
  assert.match(dynamicQr, /010212/); // Point of initiation = 12 (dynamic)
  assert.match(dynamicQr, /540525\.00/); // Amount = 25.00

  // Check CRC validity
  const body = dynamicQr.slice(0, -4);
  const crc = dynamicQr.slice(-4);
  assert.equal(crc, crc16Ccitt(body));
});

test('parseThaiSlipPayload extracts amount when Tag 54 is present', () => {
  const slipWithAmount = buildItmxSlipQr('004', 'KBANK202611270001', '50.00');
  const parsed = parseThaiSlipPayload(slipWithAmount);

  assert.equal(parsed.isValidSlipQr, true);
  assert.equal(parsed.decodedAmount, 50);
});

test('parseThaiSlipPayload flags unreadable or empty payloads', () => {
  assert.equal(parseThaiSlipPayload('').isValidSlipQr, false);
  assert.equal(parseThaiSlipPayload('not-a-valid-qr').isValidSlipQr, false);
  assert.equal(parseThaiSlipPayload('https://quickshare.example/qr').isValidSlipQr, false);
  assert.equal(parseThaiSlipPayload('000201010211520400005802TH').isValidSlipQr, false);
  const unsupportedSlipVersion = buildItmxSlipQr('014', 'REF123456', undefined, '000002');
  assert.equal(parseThaiSlipPayload(unsupportedSlipVersion).isValidSlipQr, false);
  assert.equal(parseThaiSlipQrString(unsupportedSlipVersion).qrDecoded, false);
  assert.equal(parseThaiSlipPayload(buildItmxSlipQr('x14', 'REF123456')).isValidSlipQr, false);
  assert.equal(parseThaiSlipQrString('not-a-valid-qr').reason, 'not_tlv');
});

test('resolveEffectiveEventStatus handles manual override and closes_at cutoff', () => {
  const now = Date.parse('2026-11-27T14:00:00.000Z');
  assert.equal(
    resolveEffectiveEventStatus({ status: 'waiting', closes_at: '2026-11-27T13:00:00.000Z' }, now),
    'waiting',
  );
  assert.equal(
    resolveEffectiveEventStatus({ status: 'closed', closes_at: '2026-11-27T15:00:00.000Z' }, now),
    'closed',
  );
  assert.equal(
    resolveEffectiveEventStatus({ status: 'open', closes_at: '2026-11-27T15:00:00.000Z' }, now),
    'open',
  );
  assert.equal(
    resolveEffectiveEventStatus({ status: 'open', closes_at: '2026-11-27T13:00:00.000Z' }, now),
    'closed',
  );
});

test('verifyAdminPasscode checks x-admin-passcode against ADMIN_PASSCODE', () => {
  const original = process.env.ADMIN_PASSCODE;
  process.env.ADMIN_PASSCODE = 'roseprogress12345';

  assert.equal(
    verifyAdminPasscode({ headers: { 'x-admin-passcode': 'roseprogress12345' } } as never),
    true,
  );
  assert.equal(
    verifyAdminPasscode({ headers: { 'x-admin-passcode': 'wrong-pass' } } as never),
    false,
  );
  assert.equal(verifyAdminPasscode({ headers: {} } as never), false);

  if (original === undefined) {
    delete process.env.ADMIN_PASSCODE;
  } else {
    process.env.ADMIN_PASSCODE = original;
  }
});

test('ocrMatcher handles Thai/English keywords, tone-mark normalization, and truncated names', () => {
  const thaiSlip = 'โอนเงินสำเร็จ ไปยัง คณะกรรมการนักเรียน สวนกุหลาบ... ศิริโรจน์ xxx-7573 จำนวนเงิน 50.00 บาท';
  assert.equal(hasDistinctiveKeyword(thaiSlip), true);
  assert.equal(computeRecipientMatchPct(thaiSlip), 100);
  assert.equal(parseOcrAmount(thaiSlip), 50);

  const engSlip = 'Transfer to MR. SIRIROJ PANIT / Student Council Suankularb 7573 THB 25.00';
  assert.equal(hasDistinctiveKeyword(engSlip), true);
  assert.equal(computeRecipientMatchPct(engSlip), 100);
  assert.equal(parseOcrAmount(engSlip), 25);
  assert.match(extractRecipientName(engSlip) ?? '', /SIRIROJ PANIT/i);
  assert.equal(matchesExpectedRecipientName(extractRecipientName(engSlip)), true);

  const multilineRecipient = 'ชื่อบัญชีผู้รับ\nคณะกรรมการนักเรียน สวนกุหลาบ\nยอดโอน 50.00 บาท';
  assert.equal(extractRecipientName(multilineRecipient), 'คณะกรรมการนักเรียน สวนกุหลาบ');
  assert.equal(matchesExpectedRecipientName(extractRecipientName(multilineRecipient)), true);
  assert.equal(
    matchesExpectedRecipientName(extractRecipientName('ผู้รับ: ร้านอาหารตามสั่ง\nยอดโอน 45.00 บาท')),
    false,
  );
  assert.equal(extractRecipientName('จำนวนเงิน 50.00 บาท'), null);

  const strongMatchWithoutRecipientLabel = 'SIRIROJ PANIT Student Council Suankularb 7573';
  const strongMatchPct = computeRecipientMatchPct(strongMatchWithoutRecipientLabel);
  assert.equal(strongMatchPct, 99);
  assert.equal(
    isRecipientMatchAutoApprovable({
      ocrMatchPct: strongMatchPct,
      ocrFailed: false,
      ocrReceiverName: 'SIRIROJ PANIT',
    }),
    true,
  );
  assert.equal(
    isRecipientMatchAutoApprovable({
      ocrMatchPct: strongMatchPct,
      ocrFailed: false,
      ocrReceiverName: null,
    }),
    false,
  );

  const genericRecipient = 'โอนเงิน ไปยัง ธนบุรี 45.00 บาท';
  assert.equal(computeRecipientMatchPct(genericRecipient), 25);
  assert.equal(computeRecipientMatchPct('รายการอาหาร ศิริโรจน์ 45.00 บาท'), 25);
  assert.equal(computeRecipientMatchPct('โอนเงิน ไปยัง ศิริโรจน์ xxx-7573'), 65);
  assert.equal(
    computeRecipientMatchPct('โอนเงิน ไปยัง ศิริโรจน์ xxx-7573 คณะกรรมการนักเรียน'),
    100,
  );
  assert.equal(computeRecipientMatchPct('ศิริโรจน์ xxx-7573 คณะกรรมการนักเรียน'), 75);

  const feeFirstSlip = 'ค่าธรรมเนียม 0.00 บาท ยอดโอน 100.00 บาท';
  assert.equal(parseOcrAmount(feeFirstSlip), 100);

  const nonMatchingSlip = 'โอนเงินค่าข้าว ร้านอาหารตามสั่ง 45.00 บาท';
  assert.equal(computeRecipientMatchPct(nonMatchingSlip), 0);
  assert.equal(parseOcrAmount(nonMatchingSlip), 45);
  assert.equal(hasRecipientMismatchEvidence(nonMatchingSlip), false);
  assert.equal(hasRecipientMismatchEvidence('โอนเงิน ไปยัง ร้านอาหารตามสั่ง 45.00 บาท'), true);
});

test('slip text fields parse across varied Thai bank and e-wallet wording', () => {
  const kPlusSlip = [
    'K PLUS',
    'วันที่ทำรายการ 01/12/2026 13:15',
    'โอนเงินสำเร็จ ไปยัง คณะกรรมการนักเรียน สวนกุหลาบ ศิริโรจน์ 7573',
    'ยอดโอน THB 1,250.00',
    'เลขที่รายการ TXN123456789',
  ].join('\n');

  assert.equal(parseOcrAmount(kPlusSlip), 1250);
  assert.equal(extractSlipReference(kPlusSlip), 'TXN123456789');
  assert.equal(extractSlipTimestamp(kPlusSlip), '01/12/2026 13:15');
  assert.equal(extractSlipTimestamp('วันที่ 1 ธ.ค. 2569 13:15'), '1 ธ.ค. 2569 13:15');
  assert.equal(extractSlipProvider(kPlusSlip), 'KBank');
  assert.equal(extractSlipProvider('MAKE by KBank'), 'KBank');
  assert.equal(extractSlipProvider('SCB EASY • ไทยพาณิชย์'), 'SCB');
  assert.equal(extractSlipProvider('TrueMoney Wallet • ทรูมันนี่'), 'TrueMoney');
  assert.equal(extractSlipProvider('ACME Bank transfer'), 'acme');
  assert.equal(parseOcrAmount('ค่าธรรมเนียม 1.00 บาท\nAmount: THB ๕๐.๐๐'), 50);
});

test('English K PLUS slip extracts Baht amount, multi-line receiver, masked account, and reference', () => {
  const slip = [
    'Transfer Completed',
    'STUDENT COUNCIL BY MR. / SIRIROJ PANIT',
    'xxx-x-x7573-x',
    'Amount: 5.00 Baht',
    'Fee: 0.00 Baht',
    'Transaction ID: 016335224057ATF02767',
  ].join('\n');
  const fields = parseSlipOcrFields(slip);

  assert.equal(fields.matchPct, 99);
  assert.equal(fields.amount, 5);
  assert.equal(fields.reference, '016335224057ATF02767');
  assert.equal(fields.receiverName, 'STUDENT COUNCIL BY MR. / SIRIROJ PANIT xxx-x-x7573-x');
  assert.equal(fields.receiverNameMatched, true);
  assert.equal(fields.recipientMismatch, false);
  assert.deepEqual(
    decideVoteOutcome({
      ocrMatchPct: fields.matchPct,
      ocrDetectedAmount: fields.amount,
      ocrReceiverName: fields.receiverName,
      serverTransRef: fields.reference ?? '',
      clientTransRef: fields.reference ?? '',
      expectedAmount: 5,
    }),
    { outcome: 'verified', reviewReason: 'ocr_verified' },
  );
  assert.match(
    extractRecipientName('Transfer to STUDENT COUNCIL BY MR.\nSIRIROJ PANIT\nxxx-x-x7573-x') ?? '',
    /STUDENT COUNCIL BY MR\. SIRIROJ PANIT xxx-x-x7573-x/,
  );
});

test('amount extraction supports Thai and English currency labels and ignores fees', () => {
  assert.equal(parseOcrAmount('Fee: 0.00 Baht\nAmount: 5.00 Baht'), 5);
  assert.equal(parseOcrAmount('Amount: THB 5.00\nFee: 0.00 THB'), 5);
  assert.equal(parseOcrAmount('ยอดโอน 5.00 บาท\nค่าธรรมเนียม 0.00 บาท'), 5);
  assert.equal(parseOcrAmount('Paid amount: 5.00 BAHT'), 5);
  assert.equal(parseOcrAmount('Baht 5.00\nFee: 1.00 Baht'), 5);
  assert.equal(parseOcrAmount('฿5.00'), 5);
  assert.equal(parseOcrAmount('Fee: 0.00 Baht'), null);
});

test('client uses continuous 51–69 review and 70–100 auto-approval thresholds', () => {
  assert.equal(REVIEWABLE_MATCH_PCT, 51);
  assert.equal(AUTO_APPROVE_MATCH_PCT, 70);
  assert.equal(isRecipientMatchReviewable(null), false);
  assert.equal(isRecipientMatchReviewable({ ocrMatchPct: 50, ocrFailed: false }), false);
  assert.equal(isRecipientMatchReviewable({ ocrMatchPct: 51, ocrFailed: false }), true);
  assert.equal(isRecipientMatchReviewable({ ocrMatchPct: 69, ocrFailed: false }), true);
  assert.equal(isRecipientMatchReviewable({ ocrMatchPct: 70, ocrFailed: false }), true);
  assert.equal(isRecipientMatchReviewable({ ocrMatchPct: 0, ocrFailed: true }), false);
  assert.equal(
    isRecipientMatchAutoApprovable({
      ocrMatchPct: 69,
      ocrFailed: false,
      ocrReceiverName: 'ศิริโรจน์',
    }),
    false,
  );
  assert.equal(
    isRecipientMatchAutoApprovable({
      ocrMatchPct: 70,
      ocrFailed: false,
      ocrReceiverName: 'ศิริโรจน์',
    }),
    true,
  );
});

test('decideVoteOutcome routes score boundaries and prevents underpayments from auto-approval', () => {
  assert.deepEqual(
    decideVoteOutcome({
      ocrMatchPct: 70,
      ocrDetectedAmount: 50,
      ocrReceiverName: 'ศิริโรจน์',
      serverTransRef: 'REF123',
      clientTransRef: 'REF123',
      expectedAmount: 50,
    }),
    { outcome: 'verified', reviewReason: 'ocr_verified' },
  );

  assert.deepEqual(
    decideVoteOutcome({
      ocrMatchPct: 75,
      ocrDetectedAmount: 50,
      ocrReceiverName: 'ศิริโรจน์',
      serverTransRef: 'REF123',
      clientTransRef: 'REF123',
      expectedAmount: 50,
    }),
    { outcome: 'verified', reviewReason: 'ocr_verified' },
  );

  assert.deepEqual(
    decideVoteOutcome({
      ocrMatchPct: 69,
      ocrDetectedAmount: 50,
      serverTransRef: 'REF123',
      clientTransRef: 'REF123',
      expectedAmount: 50,
    }),
    { outcome: 'flagged', reviewReason: 'partial_match' },
  );

  assert.deepEqual(
    decideVoteOutcome({
      ocrMatchPct: 51,
      ocrDetectedAmount: 50,
      serverTransRef: 'REF123',
      clientTransRef: 'REF123',
      expectedAmount: 50,
    }),
    { outcome: 'flagged', reviewReason: 'partial_match' },
  );

  assert.deepEqual(
    decideVoteOutcome({
      ocrMatchPct: 50,
      ocrDetectedAmount: 50,
      serverTransRef: 'REF123',
      clientTransRef: 'REF123',
      expectedAmount: 50,
    }),
    { outcome: 'rejected_no_match', reviewReason: 'partial_match' },
  );

  // Verified
  assert.deepEqual(
    decideVoteOutcome({
      ocrMatchPct: 100,
      ocrDetectedAmount: 50,
      ocrReceiverName: 'ศิริโรจน์',
      serverTransRef: 'REF123',
      clientTransRef: 'REF123',
      expectedAmount: 50,
    }),
    { outcome: 'verified', reviewReason: 'ocr_verified' },
  );

  // Clear mismatch -> rejected
  assert.deepEqual(
    decideVoteOutcome({
      ocrMatchPct: 0,
      ocrDetectedAmount: 50,
      ocrRecipientMismatch: true,
      serverTransRef: 'REF123',
      clientTransRef: 'REF123',
      expectedAmount: 50,
    }),
    { outcome: 'rejected_no_match', reviewReason: 'no_match' },
  );

  // A low amount is reviewable only after a strong recipient match.
  assert.deepEqual(
    decideVoteOutcome({
      ocrMatchPct: 100,
      ocrDetectedAmount: 20,
      ocrReceiverName: 'ศิริโรจน์',
      serverTransRef: 'REF123',
      clientTransRef: 'REF123',
      expectedAmount: 50,
    }),
    { outcome: 'flagged', reviewReason: 'amount_low' },
  );

  assert.deepEqual(
    decideVoteOutcome({
      ocrMatchPct: 75,
      ocrDetectedAmount: 49.99,
      ocrReceiverName: 'ศิริโรจน์',
      serverTransRef: 'REF123',
      clientTransRef: 'REF123',
      expectedAmount: 50,
    }),
    { outcome: 'flagged', reviewReason: 'amount_low' },
  );

  assert.deepEqual(
    decideVoteOutcome({
      ocrMatchPct: 75,
      ocrDetectedAmount: 50.01,
      ocrReceiverName: 'ศิริโรจน์',
      serverTransRef: 'REF123',
      clientTransRef: 'REF123',
      expectedAmount: 50,
    }),
    { outcome: 'verified', reviewReason: 'ocr_verified' },
  );

  assert.deepEqual(
    decideVoteOutcome({
      ocrMatchPct: 75,
      ocrDetectedAmount: 60,
      ocrReceiverName: 'ศิริโรจน์',
      serverTransRef: 'REF123',
      clientTransRef: 'REF123',
      expectedAmount: 50,
    }),
    { outcome: 'verified', reviewReason: 'ocr_verified' },
  );

  assert.deepEqual(
    decideVoteOutcome({
      ocrMatchPct: 75,
      ocrDetectedAmount: 50,
      ocrReceiverName: 'ศิริโรจน์',
      amountSourceMismatch: true,
      serverTransRef: 'REF123',
      clientTransRef: 'REF123',
      expectedAmount: 50,
    }),
    { outcome: 'flagged', reviewReason: 'amount_mismatch' },
  );

  assert.deepEqual(
    decideVoteOutcome({
      ocrMatchPct: 75,
      ocrDetectedAmount: 50,
      ocrReceiverName: 'ศิริโรจน์',
      serverTransRef: 'REF456',
      clientTransRef: 'REF123',
      expectedAmount: 50,
    }),
    { outcome: 'flagged', reviewReason: 'ref_mismatch' },
  );

  // OCR failure cannot be sent to the review queue.
  assert.deepEqual(
    decideVoteOutcome({
      ocrMatchPct: 0,
      ocrDetectedAmount: null,
      ocrFailed: true,
      serverTransRef: 'REF123',
      clientTransRef: 'REF123',
      expectedAmount: 50,
    }),
    { outcome: 'rejected_no_match', reviewReason: 'ocr_failed' },
  );

  // A 25% partial match is rejected instead of entering the review queue.
  assert.deepEqual(
    decideVoteOutcome({
      ocrMatchPct: 25,
      ocrDetectedAmount: 50,
      serverTransRef: 'REF123',
      clientTransRef: 'REF123',
      expectedAmount: 50,
    }),
    { outcome: 'rejected_no_match', reviewReason: 'partial_match' },
  );

  // No recipient match is rejected even without explicit mismatch evidence.
  assert.deepEqual(
    decideVoteOutcome({
      ocrMatchPct: 0,
      ocrDetectedAmount: 50,
      serverTransRef: 'REF123',
      clientTransRef: 'REF123',
      expectedAmount: 50,
    }),
    { outcome: 'rejected_no_match', reviewReason: 'partial_match' },
  );

  // Confirmed recipient with unreadable amount -> still flagged for amount review
  assert.deepEqual(
    decideVoteOutcome({
      ocrMatchPct: 100,
      ocrDetectedAmount: null,
      ocrReceiverName: 'ศิริโรจน์',
      serverTransRef: 'REF123',
      clientTransRef: 'REF123',
      expectedAmount: 50,
    }),
    { outcome: 'flagged', reviewReason: 'amount_null' },
  );

  assert.deepEqual(
    decideVoteOutcome({
      ocrMatchPct: 100,
      ocrDetectedAmount: 50,
      ocrReceiverName: 'ร้านอาหารตามสั่ง',
      serverTransRef: 'REF123',
      clientTransRef: 'REF123',
      expectedAmount: 50,
    }),
    { outcome: 'flagged', reviewReason: 'recipient_mismatch' },
  );

  assert.deepEqual(
    decideVoteOutcome({
      ocrMatchPct: 100,
      ocrDetectedAmount: 50,
      serverTransRef: 'REF123',
      clientTransRef: 'REF123',
      expectedAmount: 50,
    }),
    { outcome: 'flagged', reviewReason: 'recipient_unconfirmed' },
  );
});
