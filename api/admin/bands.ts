import type { VercelRequest, VercelResponse } from '@vercel/node';
import { requireAdmin } from '../_lib/auth.js';
import { getSupabaseAdmin } from '../_lib/supabase.js';
import { getActiveEventSettings } from '../_lib/eventStatus.js';

function slugifyBandId(name: string): string {
  const ascii = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const suffix = Date.now().toString(36).slice(-4);
  return ascii ? `band-${ascii.slice(0, 24)}-${suffix}` : `band-${Date.now().toString(36)}`;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST' && req.method !== 'PATCH' && req.method !== 'DELETE') {
    res.setHeader('Allow', 'POST, PATCH, DELETE');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!requireAdmin(req, res)) {
    return;
  }

  const supabase = getSupabaseAdmin();

  try {
    if (req.method === 'POST') {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const tagline = typeof body.tagline === 'string' ? body.tagline.trim() : '';
      const imageUrl =
        typeof body.image_url === 'string' && body.image_url.trim()
          ? body.image_url.trim()
          : '/bands/band-1.svg';
      const sortOrder = Number.isFinite(Number(body.sort_order)) ? Number(body.sort_order) : 99;
      const isActive = body.is_active === undefined ? true : Boolean(body.is_active);
      const customId = typeof body.id === 'string' ? body.id.trim() : '';

      if (!name) {
        return res.status(400).json({ error: 'กรุณากรอกชื่อวงดนตรี' });
      }

      const activeEvent = await getActiveEventSettings(supabase);
      const eventId =
        typeof body.event_id === 'number' && Number.isInteger(body.event_id)
          ? body.event_id
          : activeEvent.data?.id ?? 1;

      const id = customId || slugifyBandId(name);
      const { data, error } = await supabase
        .from('bands')
        .insert({
          id,
          event_id: eventId,
          name,
          tagline: tagline || null,
          image_url: imageUrl,
          sort_order: sortOrder,
          is_active: isActive,
          total_roses: 0,
        })
        .select('id, event_id, name, tagline, image_url, sort_order, is_active, total_roses, created_at')
        .single();

      if (error || !data) {
        if (error?.code === '23505') {
          return res.status(409).json({ error: 'รหัสวงดนตรีนี้มีอยู่แล้ว' });
        }
        return res.status(500).json({ error: 'ไม่สามารถเพิ่มวงดนตรีได้' });
      }

      return res.status(201).json({
        band: { ...data, total_roses: Number(data.total_roses ?? 0) },
      });
    }

    if (req.method === 'DELETE') {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const id =
        (typeof req.query.id === 'string' ? req.query.id.trim() : '') ||
        (typeof body.id === 'string' ? body.id.trim() : '');

      if (!id) {
        return res.status(400).json({ error: 'ไม่พบรหัสวงดนตรีที่ต้องการลบ' });
      }

      // Delete associated votes first so FK constraints (restrict or cascade) never block band removal
      const { error: delVotesErr } = await supabase
        .from('votes')
        .delete()
        .eq('band_id', id);

      if (delVotesErr) {
        console.error('Delete band votes error:', delVotesErr);
        return res.status(500).json({ error: 'ไม่สามารถลบประวัติโหวตของวงนี้ได้' });
      }

      const { error: delBandErr } = await supabase
        .from('bands')
        .delete()
        .eq('id', id);

      if (delBandErr) {
        console.error('Delete band error:', delBandErr);
        return res.status(500).json({ error: 'ไม่สามารถลบวงดนตรีได้' });
      }

      return res.status(200).json({ deletedId: id, message: 'ลบวงดนตรีเรียบร้อยแล้ว' });
    }

    // PATCH existing band (never deletes votes)
    const body = (req.body ?? {}) as Record<string, unknown>;
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    if (!id) {
      return res.status(400).json({ error: 'ไม่พบรหัสวงดนตรีที่ต้องการแก้ไข' });
    }

    const updates: Record<string, unknown> = {};
    if (typeof body.name === 'string') {
      const trimmed = body.name.trim();
      if (!trimmed) return res.status(400).json({ error: 'ชื่อวงดนตรีต้องไม่ว่างเปล่า' });
      updates.name = trimmed;
    }
    if (body.tagline !== undefined) {
      updates.tagline = typeof body.tagline === 'string' ? body.tagline.trim() || null : null;
    }
    if (body.image_url !== undefined) {
      updates.image_url =
        typeof body.image_url === 'string' && body.image_url.trim()
          ? body.image_url.trim()
          : '/bands/band-1.svg';
    }
    if (body.sort_order !== undefined && Number.isFinite(Number(body.sort_order))) {
      updates.sort_order = Number(body.sort_order);
    }
    if (typeof body.is_active === 'boolean') {
      updates.is_active = body.is_active;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'ไม่มีข้อมูลที่ต้องการแก้ไข' });
    }

    const { data, error } = await supabase
      .from('bands')
      .update(updates)
      .eq('id', id)
      .select('id, event_id, name, tagline, image_url, sort_order, is_active, total_roses, created_at')
      .single();

    if (error || !data) {
      return res.status(500).json({ error: 'ไม่สามารถอัปเดตข้อมูลวงดนตรีได้' });
    }

    return res.status(200).json({
      band: { ...data, total_roses: Number(data.total_roses ?? 0) },
    });
  } catch (err) {
    console.error('/api/admin/bands failed:', err);
    return res.status(500).json({ error: 'เกิดข้อผิดพลาดในการจัดการวงดนตรี' });
  }
}
