import crypto from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { requireAdmin } from '../_lib/auth.js';
import { getSupabaseAdmin } from '../_lib/supabase.js';

const ROSE_PRICE_THB = 5;

async function syncBandRosesFallback(bandId: string) {
  const supabase = getSupabaseAdmin();
  const { data: verifiedVotes, error: sumErr } = await supabase
    .from('votes')
    .select('roses')
    .eq('band_id', bandId)
    .eq('status', 'verified');

  if (sumErr) throw sumErr;

  const totalRoses = (verifiedVotes ?? []).reduce((sum, row) => sum + Number(row.roses ?? 0), 0);
  const { error: updateErr } = await supabase
    .from('bands')
    .update({ total_roses: totalRoses })
    .eq('id', bandId);

  if (updateErr) throw updateErr;
  return totalRoses;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST' && req.method !== 'PATCH') {
    res.setHeader('Allow', 'POST, PATCH');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!requireAdmin(req, res)) {
    return;
  }

  const supabase = getSupabaseAdmin();

  try {
    // POST: Manual Cash / Booth Roses mode (verified immediately)
    if (req.method === 'POST') {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const bandId = typeof body.bandId === 'string' ? body.bandId.trim() : '';
      const roses = typeof body.roses === 'number' ? body.roses : Number(body.roses);
      const note = typeof body.note === 'string' ? body.note.trim() : '';

      if (!bandId) {
        return res.status(400).json({ error: 'กรุณาเลือกวงดนตรี' });
      }
      if (!Number.isInteger(roses) || roses < 1 || roses > 50000) {
        return res.status(400).json({ error: 'จำนวนดอกกุหลาบไม่ถูกต้อง' });
      }

      const { data: band, error: bandErr } = await supabase
        .from('bands')
        .select('id, event_id, name')
        .eq('id', bandId)
        .maybeSingle();

      if (bandErr || !band) {
        return res.status(404).json({ error: 'ไม่พบวงดนตรีที่เลือก' });
      }

      const amountThb = roses * ROSE_PRICE_THB;
      const cashRef = `CASH-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

      const { data: vote, error: insertErr } = await supabase
        .from('votes')
        .insert({
          event_id: band.event_id ?? 1,
          band_id: bandId,
          roses,
          amount_thb: amountThb,
          trans_ref: cashRef,
          raw_payload: note ? `CASH_BOOTH: ${note}` : 'CASH_BOOTH',
          status: 'verified',
          review_reason: 'cash_booth',
        })
        .select(
          'id, event_id, band_id, roses, amount_thb, trans_ref, raw_payload, status, ocr_match_pct, ocr_detected_amount, review_reason, created_at',
        )
        .single();

      if (insertErr || !vote) {
        return res.status(500).json({ error: 'ไม่สามารถบันทึกคะแนนหน้างานได้' });
      }

      const totalRoses = await syncBandRosesFallback(bandId);

      return res.status(201).json({
        vote: {
          ...vote,
          roses: Number(vote.roses),
          amount_thb: Number(vote.amount_thb),
        },
        bandTotalRoses: totalRoses,
        message: `เพิ่มคะแนนหน้างาน ${roses} ดอกให้วง ${band.name} แล้ว`,
      });
    }

    // PATCH: Moderate vote (approve -> verified | reject -> rejected)
    const body = (req.body ?? {}) as Record<string, unknown>;
    const voteId = typeof body.voteId === 'string' ? body.voteId.trim() : '';
    const action = typeof body.action === 'string' ? body.action.trim() : '';

    if (!voteId || (action !== 'approve' && action !== 'reject')) {
      return res.status(400).json({ error: 'ข้อมูลคำสั่งตรวจสอบไม่ถูกต้อง' });
    }

    const nextStatus = action === 'approve' ? 'verified' : 'rejected';
    const nextReason = action === 'approve' ? 'admin_approved' : 'admin_rejected';

    const { data: updatedVote, error: updateErr } = await supabase
      .from('votes')
      .update({ status: nextStatus, review_reason: nextReason })
      .eq('id', voteId)
      .select(
        'id, event_id, band_id, roses, amount_thb, trans_ref, raw_payload, status, ocr_match_pct, ocr_detected_amount, review_reason, created_at',
      )
      .single();

    if (updateErr || !updatedVote) {
      return res.status(404).json({ error: 'ไม่พบรายการโหวตที่ต้องการอัปเดต' });
    }

    const totalRoses = await syncBandRosesFallback(updatedVote.band_id);

    return res.status(200).json({
      vote: {
        ...updatedVote,
        roses: Number(updatedVote.roses),
        amount_thb: Number(updatedVote.amount_thb),
      },
      bandTotalRoses: totalRoses,
      message:
        nextStatus === 'verified'
          ? 'อนุมัติรายการและเพิ่มคะแนนเรียบร้อยแล้ว'
          : 'ยกเลิกรายการเรียบร้อยแล้ว',
    });
  } catch (err) {
    console.error('/api/admin/votes failed:', err);
    return res.status(500).json({ error: 'เกิดข้อผิดพลาดในการจัดการรายการโหวต' });
  }
}
