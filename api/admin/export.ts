import type { VercelRequest, VercelResponse } from '@vercel/node';
import { requireAdmin } from '../_lib/auth.js';
import { getSupabaseAdmin } from '../_lib/supabase.js';

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!requireAdmin(req, res)) {
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const requestedEventId =
      typeof req.query.eventId === 'string' && /^\d+$/.test(req.query.eventId.trim())
        ? Number.parseInt(req.query.eventId.trim(), 10)
        : null;

    let bandsQuery = supabase.from('bands').select('id, name');
    let votesQuery = supabase
      .from('votes')
      .select(
        'id, band_id, roses, amount_thb, trans_ref, status, ocr_match_pct, ocr_detected_amount, review_reason, raw_payload, created_at',
      )
      .order('created_at', { ascending: false });

    if (requestedEventId !== null) {
      bandsQuery = bandsQuery.eq('event_id', requestedEventId);
      votesQuery = votesQuery.eq('event_id', requestedEventId);
    }

    const [bandsRes, votesRes] = await Promise.all([bandsQuery, votesQuery]);

    if (bandsRes.error || votesRes.error) {
      return res.status(500).json({ error: 'ไม่สามารถส่งออกข้อมูล CSV ได้' });
    }

    const bandNameById = new Map((bandsRes.data ?? []).map((b) => [b.id, b.name]));

    const header = [
      'vote_id',
      'created_at',
      'band_id',
      'band_name',
      'roses',
      'amount_thb',
      'status',
      'ocr_match_pct',
      'ocr_detected_amount',
      'review_reason',
      'trans_ref',
      'raw_payload',
    ];

    const rows = (votesRes.data ?? []).map((v) =>
      [
        v.id,
        v.created_at,
        v.band_id,
        bandNameById.get(v.band_id) ?? v.band_id,
        v.roses,
        v.amount_thb,
        v.status,
        v.ocr_match_pct ?? '',
        v.ocr_detected_amount ?? '',
        v.review_reason ?? '',
        v.trans_ref,
        v.raw_payload ?? '',
      ]
        .map(escapeCsvCell)
        .join(','),
    );

    const csv = `\uFEFF${[header.join(','), ...rows].join('\r\n')}`;

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="popular-vote-slips.csv"');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(csv);
  } catch (err) {
    console.error('GET /api/admin/export failed:', err);
    return res.status(500).json({ error: 'เกิดข้อผิดพลาดในการส่งออก CSV' });
  }
}
