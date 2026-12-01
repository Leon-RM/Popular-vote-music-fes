import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getSupabaseAdmin } from './_lib/supabase.js';
import {
  getActiveEventSettings,
  resolveEffectiveEventStatus,
  type EventSettingsRow,
} from './_lib/eventStatus.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // Vercel Hobby CDN caching: fast edge responses + near-zero Fluid Active CPU
  res.setHeader('Cache-Control', 'public, s-maxage=2, stale-while-revalidate=5');
  const audienceOnly = req.query.audience === '1';

  try {
    const supabase = getSupabaseAdmin();
    const eventRes = await getActiveEventSettings(supabase);

    if (eventRes.error) {
      const err = eventRes.error;
      console.error('Supabase query error in scores (event):', err);
      if (
        err?.code === 'PGRST205' ||
        err?.message?.includes('schema cache') ||
        err?.message?.includes('does not exist')
      ) {
        return res.status(500).json({
          error:
            'ยังไม่ได้สร้างตารางใน Supabase: กรุณารัน supabase/schema.sql ใน Supabase SQL Editor',
        });
      }
      return res
        .status(500)
        .json({ error: `ไม่สามารถโหลดคะแนนได้ (${err?.message || err?.code})` });
    }

    const rawEvent: EventSettingsRow = eventRes.data ?? {
      id: 0,
      event_title: 'โหวตวงดนตรีขวัญใจมหาชน',
      status: 'waiting',
      opens_at: null,
      closes_at: null,
      updated_at: new Date().toISOString(),
    };

    let bandsData: Array<{
      id: string;
      name: string;
      tagline: string | null;
      image_url: string | null;
      sort_order: number;
      total_roses?: number | string;
    }> = [];

    if (rawEvent.id > 0) {
      let bandsRes = audienceOnly
        ? await supabase
            .from('bands')
            .select('id, name, tagline, image_url, sort_order')
            .eq('event_id', rawEvent.id)
            .eq('is_active', true)
            .order('sort_order', { ascending: true })
            .order('name', { ascending: true })
        : await supabase
            .from('bands')
            .select('id, name, tagline, image_url, sort_order, total_roses')
            .eq('event_id', rawEvent.id)
            .eq('is_active', true)
            .order('total_roses', { ascending: false })
            .order('sort_order', { ascending: true })
            .order('name', { ascending: true });

      // Fallback if event_id column not yet migrated
      if (bandsRes.error && (bandsRes.error.code === '42703' || bandsRes.error.message?.includes('event_id'))) {
        bandsRes = audienceOnly
          ? await supabase
              .from('bands')
              .select('id, name, tagline, image_url, sort_order')
              .eq('is_active', true)
              .order('sort_order', { ascending: true })
              .order('name', { ascending: true })
          : await supabase
              .from('bands')
              .select('id, name, tagline, image_url, sort_order, total_roses')
              .eq('is_active', true)
              .order('total_roses', { ascending: false })
              .order('sort_order', { ascending: true })
              .order('name', { ascending: true });
      }

      if (bandsRes.error) {
        console.error('Supabase query error in scores (bands):', bandsRes.error);
        return res
          .status(500)
          .json({ error: `ไม่สามารถโหลดคะแนนได้ (${bandsRes.error.message || bandsRes.error.code})` });
      }
      bandsData = bandsRes.data ?? [];
    }

    const effectiveStatus = resolveEffectiveEventStatus(rawEvent);

    const bands = bandsData.map((band) => ({
      ...band,
      ...(audienceOnly ? {} : { total_roses: Number(band.total_roses ?? 0) }),
    }));

    return res.status(200).json({
      event: {
        event_title: rawEvent.event_title,
        status: effectiveStatus,
        opens_at: rawEvent.opens_at,
        closes_at: rawEvent.closes_at,
        updated_at: rawEvent.updated_at,
      },
      bands,
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    console.error('GET /api/scores failed:', err);
    return res.status(500).json({ error: 'เกิดข้อผิดพลาดในการเชื่อมต่อฐานข้อมูล' });
  }
}
