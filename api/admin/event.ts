import type { VercelRequest, VercelResponse } from '@vercel/node';
import { requireAdmin } from '../_lib/auth.js';
import { getSupabaseAdmin } from '../_lib/supabase.js';
import {
  getActiveEventSettings,
  resolveEffectiveEventStatus,
  type EventStatus,
} from '../_lib/eventStatus.js';

interface UpdateEventBody {
  id?: unknown;
  action?: unknown;
  event_title?: unknown;
  status?: unknown;
  opens_at?: unknown;
  closes_at?: unknown;
  archiveCurrent?: unknown;
}

const VALID_STATUSES = new Set<EventStatus>(['waiting', 'open', 'closed']);

function parseOptionalTimestamp(val: unknown): string | null | undefined {
  if (val === undefined) return undefined;
  if (val === null || val === '') return null;
  if (typeof val !== 'string') return undefined;
  const parsed = Date.parse(val);
  if (Number.isNaN(parsed)) return undefined;
  return new Date(parsed).toISOString();
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'PATCH' && req.method !== 'POST') {
    res.setHeader('Allow', 'PATCH, POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!requireAdmin(req, res)) {
    return;
  }

  const supabase = getSupabaseAdmin();

  try {
    // POST: Create a new event (optionally archiving any currently active events)
    if (req.method === 'POST') {
      const body = (req.body ?? {}) as UpdateEventBody;
      const title =
        typeof body.event_title === 'string' && body.event_title.trim()
          ? body.event_title.trim()
          : '';

      if (!title) {
        return res.status(400).json({ error: 'กรุณากรอกชื่อกิจกรรมใหม่' });
      }

      const archiveCurrent = body.archiveCurrent !== false;
      const nowIso = new Date().toISOString();

      if (archiveCurrent) {
        await supabase
          .from('event_settings')
          .update({
            is_archived: true,
            status: 'closed',
            archived_at: nowIso,
            updated_at: nowIso,
          })
          .eq('is_archived', false);
      }

      const { data: maxRow } = await supabase
        .from('event_settings')
        .select('id')
        .order('id', { ascending: false })
        .limit(1)
        .maybeSingle();

      const nextId = (maxRow?.id ?? 0) + 1;

      const { data, error } = await supabase
        .from('event_settings')
        .insert({
          id: nextId,
          event_title: title,
          status: 'waiting',
          opens_at: null,
          closes_at: null,
          is_archived: false,
          archived_at: null,
          updated_at: nowIso,
        })
        .select('id, event_title, status, opens_at, closes_at, is_archived, archived_at, updated_at')
        .single();

      if (error || !data) {
        console.error('POST /api/admin/event failed:', error);
        return res.status(500).json({
          error: `ไม่สามารถสร้างกิจกรรมใหม่ได้ (${error?.message || 'กรุณาตรวจสอบ Schema ใน Supabase'})`,
        });
      }

      return res.status(201).json({
        event: {
          ...data,
          effective_status: resolveEffectiveEventStatus(data),
        },
        message: `สร้างกิจกรรม "${title}" เรียบร้อยแล้ว`,
      });
    }

    // PATCH: Update or archive active event
    const body = (req.body ?? {}) as UpdateEventBody;
    const activeRes = await getActiveEventSettings(supabase);
    const targetId =
      typeof body.id === 'number' && Number.isInteger(body.id)
        ? body.id
        : activeRes.data?.id ?? 1;

    if (body.action === 'archive') {
      const nowIso = new Date().toISOString();
      const { data, error } = await supabase
        .from('event_settings')
        .update({
          is_archived: true,
          status: 'closed',
          archived_at: nowIso,
          updated_at: nowIso,
        })
        .eq('id', targetId)
        .select('id, event_title, status, opens_at, closes_at, is_archived, archived_at, updated_at')
        .single();

      if (error || !data) {
        console.error('Archive event failed:', error);
        return res.status(500).json({ error: 'ไม่สามารถเก็บกิจกรรมเข้าคลังได้' });
      }

      return res.status(200).json({
        event: {
          ...data,
          effective_status: resolveEffectiveEventStatus(data),
        },
        message: 'เก็บกิจกรรมเข้าคลังเรียบร้อยแล้ว',
      });
    }

    const updates: Record<string, unknown> = {
      id: targetId,
      updated_at: new Date().toISOString(),
    };

    if (typeof body.event_title === 'string') {
      const trimmed = body.event_title.trim();
      if (!trimmed) {
        return res.status(400).json({ error: 'ชื่อกิจกรรมต้องไม่ว่างเปล่า' });
      }
      updates.event_title = trimmed;
    }

    if (body.status !== undefined) {
      if (typeof body.status !== 'string' || !VALID_STATUSES.has(body.status as EventStatus)) {
        return res.status(400).json({ error: 'สถานะกิจกรรมไม่ถูกต้อง' });
      }
      updates.status = body.status;
      if (body.status === 'open' && body.closes_at === undefined) {
        updates.closes_at = null;
      }
    }

    const opensAt = parseOptionalTimestamp(body.opens_at);
    if (body.opens_at !== undefined) {
      if (opensAt === undefined) {
        return res.status(400).json({ error: 'รูปแบบเวลาเปิดโหวตไม่ถูกต้อง' });
      }
      updates.opens_at = opensAt;
    }

    const closesAt = parseOptionalTimestamp(body.closes_at);
    if (body.closes_at !== undefined) {
      if (closesAt === undefined) {
        return res.status(400).json({ error: 'รูปแบบเวลาปิดโหวตไม่ถูกต้อง' });
      }
      updates.closes_at = closesAt;
    }

    let { data, error } = await supabase
      .from('event_settings')
      .upsert(updates, { onConflict: 'id' })
      .select('id, event_title, status, opens_at, closes_at, is_archived, archived_at, updated_at')
      .single();

    if (error && (error.code === '42703' || error.message?.includes('is_archived'))) {
      const legacyRes = await supabase
        .from('event_settings')
        .upsert(updates, { onConflict: 'id' })
        .select('id, event_title, status, opens_at, closes_at, updated_at')
        .single();
      data = legacyRes.data
        ? { ...legacyRes.data, is_archived: false, archived_at: null }
        : null;
      error = legacyRes.error;
    }

    if (error || !data) {
      console.error('PATCH /api/admin/event failed:', error);
      return res.status(500).json({ error: `ไม่สามารถอัปเดตสถานะกิจกรรมได้ (${error?.message || 'unknown'})` });
    }

    return res.status(200).json({
      event: {
        ...data,
        effective_status: resolveEffectiveEventStatus(data),
      },
    });
  } catch (err) {
    console.error('/api/admin/event exception:', err);
    return res.status(500).json({ error: 'เกิดข้อผิดพลาดในการบันทึกข้อมูล' });
  }
}
