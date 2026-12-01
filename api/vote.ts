import crypto from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getSupabaseAdmin } from './_lib/supabase.js';
import {
  getActiveEventSettings,
  resolveEffectiveEventStatus,
  type EventSettingsRow,
} from './_lib/eventStatus.js';
import { parseThaiSlipPayload } from './_lib/slipVerify.js';
import {
  decideVoteOutcome,
  EXPECTED_RECEIVER_DIAGNOSTIC,
  receiverNameMatchesExpected,
} from './_lib/voteDecision.js';

const ROSE_PRICE_THB = 5;

interface VoteRequestBody {
  bandId?: unknown;
  roses?: unknown;
  amountThb?: unknown;
  transRef?: unknown;
  rawPayload?: unknown;
  ocrMatchPct?: unknown;
  ocrDetectedAmount?: unknown;
  ocrFailed?: unknown;
  ocrRecipientMismatch?: unknown;
  ocrReceiverName?: unknown;
  ocrReference?: unknown;
  ocrTimestamp?: unknown;
  ocrProvider?: unknown;
  ocrReason?: unknown;
  ocrRawText?: unknown;
}

function compactDiagnostic(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f|;]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function formatReviewDiagnostics(input: {
  reason: string;
  matchPct: number;
  expectedAmount: number;
  readAmount: number | null;
  ocrAmount: number | null;
  qrAmount: number | null;
  amountSource: string;
  clientTransRef: string;
  serverTransRef: string;
  receiverName: string;
  receiverNameMatched: boolean;
  ocrReference: string;
  provider: string;
  qrProvider: string;
  timestamp: string;
}): string {
  const fields = [
    `ea=${input.expectedAmount.toFixed(2)}`,
    `ra=${input.readAmount === null ? '?' : input.readAmount.toFixed(2)}`,
    `mp=${input.matchPct}`,
    `oa=${input.ocrAmount === null ? '?' : input.ocrAmount.toFixed(2)}`,
    `qa=${input.qrAmount === null ? '?' : input.qrAmount.toFixed(2)}`,
    `s=${input.amountSource}`,
    `en=${EXPECTED_RECEIVER_DIAGNOSTIC}`,
    `rn=${compactDiagnostic(input.receiverName, 48) || '?'}`,
    `nm=${input.receiverNameMatched ? '1' : '0'}`,
    `cl=${compactDiagnostic(input.clientTransRef, 18) || '?'}`,
    `qr=${compactDiagnostic(input.serverTransRef, 18) || '?'}`,
    `or=${compactDiagnostic(input.ocrReference, 18) || '?'}`,
    `p=${compactDiagnostic(input.provider, 14) || '?'}`,
    `qp=${compactDiagnostic(input.qrProvider, 14) || '?'}`,
    `t=${compactDiagnostic(input.timestamp, 20) || '?'}`,
  ];
  return `${input.reason}|${fields.join('|')}`.slice(0, 480);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const body = (req.body ?? {}) as VoteRequestBody;
    const bandId = typeof body.bandId === 'string' ? body.bandId.trim() : '';
    const roses = typeof body.roses === 'number' ? body.roses : Number(body.roses);
    const amountThb = typeof body.amountThb === 'number' ? body.amountThb : Number(body.amountThb);
    const clientTransRef = typeof body.transRef === 'string' ? body.transRef.trim() : '';
    const rawPayload = typeof body.rawPayload === 'string' ? body.rawPayload.trim() : '';

    // --- Sanitize OCR inputs ---
    const ocrMatchPct =
      typeof body.ocrMatchPct === 'number' && Number.isFinite(body.ocrMatchPct)
        ? Math.round(Math.max(0, Math.min(100, body.ocrMatchPct)))
        : 0;
    const ocrDetectedAmount =
      typeof body.ocrDetectedAmount === 'number' &&
      Number.isFinite(body.ocrDetectedAmount) &&
      body.ocrDetectedAmount > 0
        ? body.ocrDetectedAmount
        : null;
    const ocrFailed = body.ocrFailed === true;
    const ocrRecipientMismatch = body.ocrRecipientMismatch === true;
    const ocrReceiverName = compactDiagnostic(body.ocrReceiverName, 64);
    const ocrReference = compactDiagnostic(body.ocrReference, 40);
    const ocrTimestamp = compactDiagnostic(body.ocrTimestamp, 24);
    const ocrProvider = compactDiagnostic(body.ocrProvider, 20);
    const clientOcrReason = typeof body.ocrReason === 'string' ? body.ocrReason.slice(0, 64) : '';
    const ocrRawText = typeof body.ocrRawText === 'string' ? body.ocrRawText.slice(0, 2000) : '';
    // Client reason is diagnostic only — never used for the decision or review_reason.

    if (!bandId) {
      return res.status(400).json({ error: 'กรุณาเลือกวงดนตรีที่ต้องการโหวต' });
    }
    if (!Number.isInteger(roses) || roses < 1 || roses > 10000) {
      return res.status(400).json({ error: 'จำนวนดอกกุหลาบไม่ถูกต้อง (ขั้นต่ำ 1 ดอก)' });
    }

    const expectedAmount = roses * ROSE_PRICE_THB;
    if (!Number.isFinite(amountThb) || Math.abs(amountThb - expectedAmount) > 0.01) {
      return res.status(400).json({ error: 'ยอดเงินไม่ตรงกับจำนวนดอกกุหลาบที่เลือก' });
    }

    const supabase = getSupabaseAdmin();

    // 1. Check active event status server-side (403 takes priority)
    const { data: eventData, error: eventErr } = await getActiveEventSettings(supabase);

    if (eventErr) {
      return res.status(500).json({ error: 'ไม่สามารถตรวจสอบสถานะกิจกรรมได้' });
    }

    const eventSettings: EventSettingsRow = eventData ?? {
      id: 0,
      event_title: 'โหวตวงดนตรีขวัญใจมหาชน',
      status: 'waiting',
      opens_at: null,
      closes_at: null,
      updated_at: new Date().toISOString(),
    };

    const effectiveStatus = resolveEffectiveEventStatus(eventSettings);
    if (effectiveStatus === 'waiting') {
      return res.status(403).json({ error: 'ยังไม่เปิดรับโหวต กรุณารอสักครู่' });
    }
    if (effectiveStatus === 'closed') {
      return res.status(403).json({ error: 'ปิดรับโหวตแล้ว ขอบคุณที่ร่วมสนุก' });
    }

    // 2. Check active band (and verify it belongs to the active event)
    const { data: band, error: bandErr } = await supabase
      .from('bands')
      .select('id, event_id, name, is_active')
      .eq('id', bandId)
      .maybeSingle();

    if (bandErr) {
      return res.status(500).json({ error: 'ไม่สามารถตรวจสอบข้อมูลวงดนตรีได้' });
    }
    if (!band || !band.is_active || (eventSettings.id > 0 && band.event_id && band.event_id !== eventSettings.id)) {
      return res.status(400).json({ error: 'ไม่พบวงดนตรีที่เลือก หรือวงนี้ปิดรับโหวตแล้ว' });
    }

    const targetEventId = band.event_id ?? (eventSettings.id > 0 ? eventSettings.id : 1);

    // 3. Server-side TLV re-parse — derive TransRef independently of the client
    const parsed = parseThaiSlipPayload(rawPayload);
    const serverTransRef = parsed.isValidSlipQr && parsed.transRef ? parsed.transRef : '';
    if (parsed.isPromptPayPaymentQr) {
      return res.status(400).json({
        error: 'คิวอาร์รับเงินไม่ใช่สลิปโอนเงิน กรุณาอัปโหลดสลิปที่มีคิวอาร์สลิป PromptPay ที่ถูกต้องเท่านั้น',
      });
    }
    if (!parsed.isValidSlipQr || !serverTransRef) {
      return res.status(400).json({
        error: 'กรุณาอัปโหลดสลิปโอนเงินที่มีคิวอาร์สลิป PromptPay ที่ถูกต้องเท่านั้น',
      });
    }

    const finalTransRef = serverTransRef;

    // 4. Duplicate trans_ref check BEFORE insert (409 takes priority over 400)
    const { count, error: dupErr } = await supabase
      .from('votes')
      .select('id', { count: 'exact', head: true })
      .eq('trans_ref', finalTransRef)
      .neq('status', 'rejected');

    if (dupErr) {
      console.error('Duplicate check error:', dupErr);
      return res.status(500).json({ error: 'เกิดข้อผิดพลาดภายในระบบ' });
    }
    if ((count ?? 0) > 0) {
      return res.status(409).json({ error: 'สลิปนี้ถูกใช้งานไปแล้ว' });
    }

    // 5. Server-side decision (client ocrReason is never used here — diagnostic only)
    if (clientOcrReason) {
      console.log('[vote] client ocrReason (diagnostic):', clientOcrReason);
    }
    const qrAmount = parsed.decodedAmount;
    const readAmount = ocrDetectedAmount ?? qrAmount;
    const amountSourceMismatch =
      ocrDetectedAmount !== null &&
      qrAmount !== null &&
      Math.round(ocrDetectedAmount * 100) !== Math.round(qrAmount * 100);
    const amountSource = ocrDetectedAmount !== null && qrAmount !== null
      ? 'ocr+qr'
      : ocrDetectedAmount !== null
        ? 'ocr'
        : qrAmount !== null
          ? 'qr'
          : 'unknown';
    const provider = ocrProvider || parsed.provider || '';
    const decision = decideVoteOutcome({
      ocrMatchPct,
      ocrDetectedAmount: readAmount,
      amountSourceMismatch,
      ocrFailed,
      ocrRecipientMismatch,
      ocrReceiverName,
      serverTransRef,
      clientTransRef,
      expectedAmount,
    });
    const reviewReason = formatReviewDiagnostics({
      reason: decision.reviewReason,
      matchPct: ocrMatchPct,
      expectedAmount,
      readAmount,
      ocrAmount: ocrDetectedAmount,
      qrAmount,
      amountSource,
      clientTransRef,
      serverTransRef,
      receiverName: ocrReceiverName,
      receiverNameMatched: receiverNameMatchesExpected(ocrReceiverName),
      ocrReference,
      provider,
      qrProvider: parsed.provider ?? parsed.bankCode ?? '',
      timestamp: ocrTimestamp,
    });

    if (decision.outcome === 'rejected_no_match') {
      return res.status(400).json({
        error: 'ชื่อบัญชีผู้รับไม่ตรง',
      });
    }

    if (decision.outcome === 'verified') {
      const { error: insertErr } = await supabase.from('votes').insert({
        event_id: targetEventId,
        band_id: bandId,
        roses,
        amount_thb: expectedAmount,
        trans_ref: finalTransRef,
        raw_payload: rawPayload.slice(0, 1000),
        status: 'verified',
        ocr_match_pct: ocrMatchPct,
        ocr_detected_amount: readAmount,
        review_reason: reviewReason,
        ocr_raw_text: ocrRawText,
      });

      if (insertErr) {
        if (insertErr.code === '23505') {
          return res.status(409).json({ error: 'สลิปนี้ถูกใช้งานไปแล้ว' });
        }
        console.error('Insert verified vote error:', insertErr);
        return res.status(500).json({ error: 'ไม่สามารถบันทึกผลโหวตได้ กรุณาลองใหม่อีกครั้ง' });
      }

      return res.status(201).json({
        status: 'verified',
        bandId,
        bandName: band.name,
        roses,
        amountThb: expectedAmount,
        transRef: finalTransRef,
        message: `ส่งดอกกุหลาบ ${roses} ดอกให้วง ${band.name} สำเร็จแล้ว!`,
      });
    }

    // decision.outcome === 'flagged'
    const fallbackRef = finalTransRef.length >= 6
      ? finalTransRef
      : `FLAGGED-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const { error: insertFlagErr } = await supabase.from('votes').insert({
      event_id: targetEventId,
      band_id: bandId,
      roses,
      amount_thb: expectedAmount,
      trans_ref: fallbackRef,
      raw_payload: rawPayload.slice(0, 1000),
      status: 'flagged',
      ocr_match_pct: ocrMatchPct,
      ocr_detected_amount: ocrDetectedAmount,
      review_reason: reviewReason,
      ocr_raw_text: ocrRawText,
    });

    if (insertFlagErr) {
      if (insertFlagErr.code === '23505') {
        return res.status(409).json({ error: 'สลิปนี้ถูกใช้งานไปแล้ว' });
      }
      console.error('Insert flagged vote error:', insertFlagErr);
      return res.status(500).json({ error: 'ไม่สามารถบันทึกรายการตรวจสอบได้ กรุณาลองใหม่' });
    }

    return res.status(202).json({
      status: 'flagged',
      bandId,
      bandName: band.name,
      roses,
      amountThb: expectedAmount,
      transRef: fallbackRef,
      message: 'รายการของคุณถูกส่งให้ทีมงานตรวจสอบแล้ว',
    });
  } catch (err) {
    console.error('POST /api/vote failed:', err);
    return res.status(500).json({ error: 'เกิดข้อผิดพลาดภายในระบบ' });
  }
}
