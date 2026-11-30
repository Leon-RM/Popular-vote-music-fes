import type { SupabaseClient } from '@supabase/supabase-js';

export type EventStatus = 'waiting' | 'open' | 'closed';

export interface EventSettingsRow {
  id: number;
  event_title: string;
  status: EventStatus;
  opens_at: string | null;
  closes_at: string | null;
  is_archived?: boolean;
  archived_at?: string | null;
  updated_at: string;
}

export function resolveEffectiveEventStatus(
  settings: Pick<EventSettingsRow, 'status' | 'closes_at'>,
  nowMs: number = Date.now(),
): EventStatus {
  if (settings.status === 'waiting') {
    return 'waiting';
  }
  if (settings.status === 'closed') {
    return 'closed';
  }
  if (settings.status === 'open' && settings.closes_at) {
    const closesAtMs = Date.parse(settings.closes_at);
    if (!Number.isNaN(closesAtMs) && nowMs >= closesAtMs) {
      return 'closed';
    }
  }
  return 'open';
}

/**
 * Fetches the current active (non-archived) event.
 * Falls back gracefully to id = 1 if the DB hasn't been migrated with is_archived yet.
 */
export async function getActiveEventSettings(
  supabase: SupabaseClient,
): Promise<{ data: EventSettingsRow | null; error: { code?: string; message?: string } | null }> {
  const res = await supabase
    .from('event_settings')
    .select('id, event_title, status, opens_at, closes_at, is_archived, archived_at, updated_at')
    .eq('is_archived', false)
    .order('id', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (res.error && (res.error.code === '42703' || res.error.message?.includes('is_archived'))) {
    const legacy = await supabase
      .from('event_settings')
      .select('id, event_title, status, opens_at, closes_at, updated_at')
      .eq('id', 1)
      .maybeSingle();
    return {
      data: legacy.data ? { ...legacy.data, is_archived: false, archived_at: null } : null,
      error: legacy.error,
    };
  }

  return { data: res.data as EventSettingsRow | null, error: res.error };
}
