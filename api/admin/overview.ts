import type { VercelRequest, VercelResponse } from '@vercel/node';
import { requireAdmin } from '../_lib/auth.js';
import { getSupabaseAdmin } from '../_lib/supabase.js';
import {
  getActiveEventSettings,
  resolveEffectiveEventStatus,
  type EventSettingsRow,
} from '../_lib/eventStatus.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!requireAdmin(req, res)) {
    return;
  }

  res.setHeader('Cache-Control', 'no-store');

  try {
    const statusFilter =
      typeof req.query.status === 'string' ? req.query.status.trim() : 'all';
    const rawLimit = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 200;
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 500) : 200;
    const requestedEventId =
      typeof req.query.eventId === 'string' && /^\d+$/.test(req.query.eventId.trim())
        ? Number.parseInt(req.query.eventId.trim(), 10)
        : null;

    const supabase = getSupabaseAdmin();

    const targetEventPromise = requestedEventId !== null
      ? async () => {
          const { data, error } = await supabase
            .from('event_settings')
            .select('id, event_title, status, opens_at, closes_at, is_archived, archived_at, updated_at')
            .eq('id', requestedEventId)
            .maybeSingle();
          return { data: data as EventSettingsRow | null, error };
        }
      : () => getActiveEventSettings(supabase);
    const archivedEventsPromise = supabase
      .from('event_settings')
      .select('id, event_title, status, archived_at, updated_at')
      .eq('is_archived', true)
      .order('id', { ascending: false });

    const [targetEventRes, archivedRes] = await Promise.all([
      targetEventPromise(),
      archivedEventsPromise,
    ]);

    let targetEvent: EventSettingsRow | null = null;
    if (requestedEventId !== null) {
      if (targetEventRes.error) {
        return res.status(500).json({ error: `ไม่สามารถโหลดข้อมูลกิจกรรมได้ (${targetEventRes.error.message})` });
      }
      targetEvent = targetEventRes.data;
    } else {
      const activeRes = targetEventRes;
      if (activeRes.error) {
        const anyError = activeRes.error;
        if (
          anyError.code === 'PGRST205' ||
          anyError.message?.includes('schema cache') ||
          anyError.message?.includes('does not exist')
        ) {
          return res.status(500).json({
            error:
              'ยังไม่ได้สร้างตารางใน Supabase: กรุณานำไฟล์ supabase/schema.sql และ seed.sql ไป Run ใน SQL Editor ของ Supabase',
          });
        }
        return res.status(500).json({
          error: `ไม่สามารถโหลดข้อมูลผู้ดูแลระบบได้ (${anyError.message || anyError.code})`,
        });
      }
      targetEvent = activeRes.data;
    }

    let archivedEventsList: Array<
      Pick<EventSettingsRow, 'id' | 'event_title' | 'status' | 'archived_at' | 'updated_at'>
    > = [];
    if (!archivedRes.error && archivedRes.data) {
      archivedEventsList = archivedRes.data;
    }

    const activeEventId = targetEvent?.id ?? null;

    let bandsQuery = supabase
      .from('bands')
      .select('id, name, tagline, image_url, sort_order, is_active, total_roses, created_at')
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true });
    if (activeEventId !== null) {
      bandsQuery = bandsQuery.eq('event_id', activeEventId);
    }

    let votesQuery = supabase
      .from('votes')
      .select(
        'id, band_id, roses, amount_thb, trans_ref, status, ocr_match_pct, ocr_detected_amount, review_reason, created_at',
      )
      .order('created_at', { ascending: false })
      .limit(limit);
    if (activeEventId !== null) {
      votesQuery = votesQuery.eq('event_id', activeEventId);
    }
    if (statusFilter === 'verified' || statusFilter === 'flagged' || statusFilter === 'rejected') {
      votesQuery = votesQuery.eq('status', statusFilter);
    }

    let countsQuery = supabase.from('votes').select('status, roses, amount_thb');
    if (activeEventId !== null) {
      countsQuery = countsQuery.eq('event_id', activeEventId);
    }

    const [bandsRes, votesRes, allVotesCountsRes, archivedBandsRes, archivedVotesRes] =
      await Promise.all([
        activeEventId !== null ? bandsQuery : Promise.resolve({ data: [], error: null }),
        activeEventId !== null ? votesQuery : Promise.resolve({ data: [], error: null }),
        activeEventId !== null ? countsQuery : Promise.resolve({ data: [], error: null }),
        archivedEventsList.length > 0
          ? supabase
              .from('bands')
              .select('event_id')
              .in(
                'event_id',
                archivedEventsList.map((e) => e.id),
              )
          : Promise.resolve({ data: [], error: null }),
        archivedEventsList.length > 0
          ? supabase
              .from('votes')
              .select('event_id, roses, amount_thb')
              .eq('status', 'verified')
              .in(
                'event_id',
                archivedEventsList.map((e) => e.id),
              )
          : Promise.resolve({ data: [], error: null }),
      ]);

    const anyError = bandsRes.error || votesRes.error || allVotesCountsRes.error;
    if (anyError) {
      console.error('Supabase query error in admin/overview:', anyError);
      return res.status(500).json({
        error: `ไม่สามารถโหลดข้อมูลผู้ดูแลระบบได้ (${anyError.message || anyError.code})`,
      });
    }

    const summary = {
      verifiedCount: 0,
      flaggedCount: 0,
      rejectedCount: 0,
      verifiedRoses: 0,
      verifiedThb: 0,
    };

    for (const row of allVotesCountsRes.data ?? []) {
      if (row.status === 'verified') {
        summary.verifiedCount += 1;
        summary.verifiedRoses += Number(row.roses ?? 0);
        summary.verifiedThb += Number(row.amount_thb ?? 0);
      } else if (row.status === 'flagged') {
        summary.flaggedCount += 1;
      } else if (row.status === 'rejected') {
        summary.rejectedCount += 1;
      }
    }

    const bandCountByEvent = new Map<number, number>();
    for (const row of (archivedBandsRes.data ?? []) as Array<{ event_id: number }>) {
      bandCountByEvent.set(row.event_id, (bandCountByEvent.get(row.event_id) ?? 0) + 1);
    }

    const rosesByEvent = new Map<number, number>();
    const thbByEvent = new Map<number, number>();
    for (const row of (archivedVotesRes.data ?? []) as Array<{
      event_id: number;
      roses: number;
      amount_thb: number;
    }>) {
      rosesByEvent.set(row.event_id, (rosesByEvent.get(row.event_id) ?? 0) + Number(row.roses ?? 0));
      thbByEvent.set(row.event_id, (thbByEvent.get(row.event_id) ?? 0) + Number(row.amount_thb ?? 0));
    }

    const archivedEvents = archivedEventsList.map((ev) => ({
      id: ev.id,
      event_title: ev.event_title,
      status: ev.status,
      archived_at: ev.archived_at ?? null,
      updated_at: ev.updated_at,
      bandCount: bandCountByEvent.get(ev.id) ?? 0,
      verifiedRoses: rosesByEvent.get(ev.id) ?? 0,
      verifiedThb: thbByEvent.get(ev.id) ?? 0,
    }));

    return res.status(200).json({
      event: targetEvent
        ? {
            ...targetEvent,
            is_archived: Boolean(targetEvent.is_archived),
            archived_at: targetEvent.archived_at ?? null,
            effective_status: resolveEffectiveEventStatus(targetEvent),
          }
        : null,
      archivedEvents,
      bands: (bandsRes.data ?? []).map((b) => ({
        ...b,
        total_roses: Number(b.total_roses ?? 0),
      })),
      votes: (votesRes.data ?? []).map((v) => ({
        ...v,
        roses: Number(v.roses ?? 0),
        amount_thb: Number(v.amount_thb ?? 0),
        ocr_match_pct: v.ocr_match_pct === null || v.ocr_match_pct === undefined ? null : Number(v.ocr_match_pct),
        ocr_detected_amount:
          v.ocr_detected_amount === null || v.ocr_detected_amount === undefined
            ? null
            : Number(v.ocr_detected_amount),
        review_reason: v.review_reason ?? null,
      })),
      summary,
    });
  } catch (err) {
    console.error('GET /api/admin/overview failed:', err);
    return res.status(500).json({ error: 'เกิดข้อผิดพลาดในการโหลดข้อมูล' });
  }
}
