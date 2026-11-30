import crypto from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getSupabaseAdmin } from './_lib/supabase.js';
import {
  getActiveEventSettings,
  resolveEffectiveEventStatus,
  type EventSettingsRow,
} from './_lib/eventStatus.js';
import { parseThaiSlipPayload } from './_lib/slipVerify.js';
import { decideVoteOutcome } from './_lib/voteDecision.js';

const ROSE_PRICE_THB = 5;

interface VoteRequestBody {
  bandId?: unknown;
  roses?: unknown;
  amountThb?: unknown;
  transRef?: unknown;
  rawPayload?: unknown;
  qrDecoded?: unknown;
  ocrMatchPct?: unknown;
  ocrDetectedAmount?: unknown;
  ocrFailed?: unknown;
  ocrReason?: unknown;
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
    const qrDecoded = body.qrDecoded === true;

    // --- Sanitize OCR inputs ---
    const ocrMatchPct =
      typeof body.ocrMatchPct === 'number' && Number.isFinite(body.ocrMatchPct)
        ? Math.max(0, Math.min(100, body.ocrMatchPct))
        : 0;
    const ocrDetectedAmount =
      typeof body.ocrDetectedAmount === 'number' &&
      Number.isFinite(body.ocrDetectedAmount) &&
      body.ocrDetectedAmount > 0
        ? body.ocrDetectedAmount
        : null;
    const ocrFailed = body.ocrFailed === true;
    const clientOcrReason = typeof body.ocrReason === 'string' ? body.ocrReason.slice(0, 64) : '';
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
    const finalTransRef = serverTransRef || clientTransRef;

    // 4. Unreadable QR (no server ref and no QR at all) → immediate flagged insert
    const isPromptPayQr = parsed.isPromptPayPaymentQr;
    if (!qrDecoded && !finalTransRef) {
      const fallbackRef = `FLAGGED-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
      const payloadToStore = rawPayload || (isPromptPayQr ? 'PROMPTPAY_QR_UPLOADED' : 'UNREADABLE_QR:NONE');

      const { error: insertFlagErr } = await supabase.from('votes').insert({
        event_id: targetEventId,
        band_id: bandId,
        roses,
        amount_thb: expectedAmount,
        trans_ref: fallbackRef,
        raw_payload: payloadToStore.slice(0, 1000),
        status: 'flagged',
        ocr_match_pct: ocrMatchPct,
        ocr_detected_amount: ocrDetectedAmount,
        review_reason: isPromptPayQr ? 'promptpay_qr' : 'no_qr',
      });

      if (insertFlagErr) {
        console.error('Insert flagged vote error:', insertFlagErr);
        return res.status(500).json({ error: 'ไม่สามารถบันทึกรายการตรวจสอบได้ กรุณาลองใหม่' });
      }

      return res.status(202).json({
        status: 'flagged',
        bandId,
        bandName: band.name,
        roses,
        amountThb: expectedAmount,
        message: 'ระบบไม่สามารถอ่าน QR จากสลิปได้ชัดเจน รายการของคุณถูกส่งให้ทีมงานตรวจสอบแล้ว',
      });
    }

    // 5. Duplicate trans_ref check BEFORE insert (409 takes priority over 400)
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

    // 6. PromptPay receive-money QR is never verified
    if (isPromptPayQr) {
      const fallbackRef = `FLAGGED-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
      const { error: insertFlagErr } = await supabase.from('votes').insert({
        event_id: targetEventId,
        band_id: bandId,
        roses,
        amount_thb: expectedAmount,
        trans_ref: fallbackRef,
        raw_payload: (rawPayload || 'PROMPTPAY_QR_UPLOADED').slice(0, 1000),
        status: 'flagged',
        ocr_match_pct: ocrMatchPct,
        ocr_detected_amount: ocrDetectedAmount,
        review_reason: 'promptpay_qr',
      });

      if (insertFlagErr) {
        console.error('Insert flagged vote error:', insertFlagErr);
        return res.status(500).json({ error: 'ไม่สามารถบันทึกรายการตรวจสอบได้ กรุณาลองใหม่' });
      }

      return res.status(202).json({
        status: 'flagged',
        bandId,
        bandName: band.name,
        roses,
        amountThb: expectedAmount,
        message: 'สลิปนี้เป็น QR รับเงิน (PromptPay) ไม่ใช่สลิปโอนเงิน รายการของคุณถูกส่งให้ทีมงานตรวจสอบแล้ว',
      });
    }

    // 7. Server-side decision (client ocrReason is never used here — diagnostic only)
    if (clientOcrReason) {
      console.log('[vote] client ocrReason (diagnostic):', clientOcrReason);
    }
    const decision = decideVoteOutcome({
      ocrMatchPct,
      ocrDetectedAmount,
      ocrFailed,
      serverTransRef,
      clientTransRef,
      expectedAmount,
    });
    const reviewReason = decision.reviewReason;

    if (decision.outcome === 'rejected_no_match' || decision.outcome === 'rejected_amount') {
      return res.status(400).json({
        error: 'ชื่อบัญชีปลายทางหรือยอดเงินไม่ตรงกับบัญชีรับโหวต กรุณาตรวจสอบสลิปอีกครั้ง',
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
        ocr_detected_amount: ocrDetectedAmount,
        review_reason: reviewReason,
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

