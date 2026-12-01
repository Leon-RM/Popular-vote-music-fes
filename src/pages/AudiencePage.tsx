import { useCallback, useEffect, useState } from 'react';
import type { BandItem, PublicEventInfo } from '../types';
import { useTheme } from '../lib/theme';
import { ThemeToggle } from '../components/ThemeToggle';
import { VoteModal } from '../components/VoteModal';
import {
  PixelMusicNoteIcon,
  PixelRoseIcon,
} from '../components/PixelIcons';

function formatThaiDateTime(iso: string | null) {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' });
}

interface AudienceData {
  event: PublicEventInfo;
  bands: Array<Omit<BandItem, 'total_roses'>>;
}

export function AudiencePage() {
  const { theme, toggleTheme } = useTheme();
  const [data, setData] = useState<AudienceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedBand, setSelectedBand] = useState<Pick<BandItem, 'id' | 'name' | 'image_url'> | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const fetchAudienceData = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch('/api/scores?audience=1', { cache: 'no-store' });
      if (!res.ok) throw new Error();
      const json = (await res.json()) as AudienceData;
      setData(json);
    } catch { setError('ไม่สามารถโหลดข้อมูลกิจกรรมได้'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void fetchAudienceData(); }, [fetchAudienceData]);

  const status = data?.event.status ?? 'waiting';
  const eventTitle = data?.event.event_title ?? 'โหวตวงดนตรีขวัญใจมหาชน';
  const bands = data?.bands ?? [];
  const opensAtLabel = formatThaiDateTime(data?.event.opens_at ?? null);

  return (
    <div className="min-h-dvh max-w-md mx-auto px-3 py-3 pb-10 flex flex-col gap-3">

      {/* ════════ HEADER ════════ */}
      <header className="px-card p-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-10 h-10 border-[3px] border-[var(--border)] bg-[var(--pink-lt)] flex items-center justify-center shrink-0"
            style={{ boxShadow: '2px 2px 0 var(--shadow)' }}>
            <PixelMusicNoteIcon size={22} />
          </div>
          <div className="min-w-0">
            <h1 className="font-pixel text-[13px] leading-tight truncate" style={{ color: 'var(--ink)' }}>
              {eventTitle}
            </h1>
            <p className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>🌹 1 ดอก = 5 บาท</p>
          </div>
        </div>
        <ThemeToggle theme={theme} onToggle={toggleTheme} />
      </header>

      {/* Toast */}
      {toast && (
        <div className="px-card-pink p-2.5 flex items-center justify-between gap-2 animate-pop">
          <span className="flex items-center gap-1.5 text-xs font-bold" style={{ color: 'var(--ink)' }}>
            <PixelRoseIcon size={18} /> {toast}
          </span>
          <button type="button" onClick={() => setToast(null)}
            className="px-btn px-btn-blue min-h-[36px] px-2.5 text-xs">ซ่อน</button>
        </div>
      )}

      {/* Error */}
      {error && (
        <div className="px-card p-3 border-red-500 flex items-center justify-between gap-2 bg-red-50 dark:bg-red-950/50">
          <span className="text-red-700 dark:text-red-300 text-xs font-bold">{error}</span>
        </div>
      )}

      {/* ════════ LOADING ════════ */}
      {loading ? (
        <div className="px-card p-8 text-center space-y-4">
          <div className="flex justify-center gap-3">
            {['bg-[#FF85A1]','bg-[#5BC8F5]','bg-[#FFE135]'].map((c, i) => (
              <span key={i}
                className={`w-5 h-5 border-[3px] border-[var(--border)] ${c} bounce-sq delay-${i+1}`}
                style={{ boxShadow: '3px 3px 0 var(--shadow)', display: 'inline-block' }} />
            ))}
          </div>
          <p className="font-pixel text-[12px]">กำลังโหลด...</p>
        </div>

      ) : status === 'waiting' ? (
        /* ════════ STATE: WAITING ════════ */
        <main className="space-y-3">
          <section className="px-card p-4 space-y-3 text-center">
            <span className="px-badge" style={{ background: 'var(--blue-lt)', color: '#1E1630' }}>
              ⏳ รอเปิดระบบโหวต
            </span>

            <h2 className="font-pixel text-[16px] leading-snug">🎸 เตรียมพบวงดนตรีโรงเรียน!</h2>
            <p className="text-sm" style={{ color: 'var(--ink-muted)' }}>
              ระบบจะเปิดให้ส่งดอกกุหลาบเมื่อพิธีกรประกาศเปิดโหวต
            </p>

            {opensAtLabel && (
              <div className="px-card-blue p-2 inline-block text-xs font-bold">
                ⏰ กำหนดเปิดโหวต: {opensAtLabel}
              </div>
            )}

          </section>

          {/* Preview list */}
          <div className="flex items-center justify-between px-1 py-1">
            <span className="font-pixel text-[11px]">วงที่เข้าประกวด ({bands.length} วง)</span>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {bands.map((band, idx) => (
              <div key={band.id} className="px-card p-2.5 flex items-center gap-2.5">
                <img src={band.image_url || '/bands/band-1.svg'} alt={band.name}
                  className="w-10 h-10 border-[2px] border-[var(--border)] object-cover shrink-0 bg-white" />
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-[13px] truncate">{idx + 1}. {band.name}</p>
                  {band.tagline && <p className="text-[10px] truncate" style={{ color: 'var(--ink-muted)' }}>{band.tagline}</p>}
                </div>
              </div>
            ))}
          </div>
        </main>

      ) : status === 'closed' ? (
        /* ════════ STATE: CLOSED ════════ */
        <main className="space-y-3">
          <section className="px-card p-4 text-center space-y-2.5">
            <span className="px-badge" style={{ background: 'var(--pink-lt)', color: '#1E1630' }}>
              🏆 ปิดรับโหวตแล้ว
            </span>
            <h2 className="font-pixel text-[15px]">ผลโหวต Popular Vote 🎉</h2>
            <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>
              ขอบคุณทุกแรงเชียร์ 💖
            </p>
          </section>

          <div className="flex flex-col gap-3">
            {bands.map((band) => {
              return (
                <div key={band.id} className="px-card overflow-hidden">
                  <div className="p-3 flex items-center gap-3">
                    <img src={band.image_url || '/bands/band-1.svg'} alt={band.name}
                      className="w-12 h-12 border-[3px] border-[var(--border)] object-cover shrink-0 bg-white"
                      style={{ boxShadow: '2px 2px 0 var(--shadow)' }} />
                    <div className="min-w-0 flex-1 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-bold text-[14px] truncate">{band.name}</p>
                        {band.tagline && <p className="text-[11px] truncate" style={{ color: 'var(--ink-muted)' }}>{band.tagline}</p>}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </main>

      ) : (
        /* ════════ STATE: OPEN ════════ */
        <main className="space-y-3">
          {/* Live status */}
          <section className="px-card p-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="relative flex h-3 w-3 shrink-0">
                <span className="animate-ping absolute inline-flex h-full w-full bg-emerald-400 opacity-75" style={{ borderRadius: 0 }} />
                <span className="relative inline-flex h-3 w-3 bg-emerald-500 border-[2px] border-[var(--border)]" style={{ borderRadius: 0 }} />
              </span>
              <div className="min-w-0">
                <p className="text-[12px] font-bold">🌹 กำลังเปิดโหวต!</p>
              </div>
            </div>
          </section>

          {/* Band cards — 2-column grid */}
          <div className="grid grid-cols-2 gap-2.5">
            {bands.map((band, idx) => {
              const btnBg = idx % 2 === 0 ? 'px-btn-pink' : 'px-btn-blue';

              return (
                <article key={band.id} className="px-card flex flex-col justify-between overflow-hidden">
                  <div className="p-2.5 space-y-2 flex-1 flex flex-col">
                    <div className="relative aspect-square w-full border-[3px] border-[var(--border)] bg-white overflow-hidden"
                      style={{ boxShadow: '2px 2px 0 var(--shadow)' }}>
                      <img src={band.image_url || '/bands/band-1.svg'} alt={band.name}
                        className="w-full h-full object-cover" />
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <h2 className="font-bold text-[13px] leading-snug line-clamp-2" style={{ color: 'var(--ink)' }}>
                        {band.name}
                      </h2>
                      {band.tagline && (
                        <p className="text-[10px] truncate" style={{ color: 'var(--ink-muted)' }}>
                          {band.tagline}
                        </p>
                      )}
                    </div>

                    <button type="button" onClick={() => setSelectedBand(band)}
                      className={`px-btn ${btnBg} w-full min-h-[42px] px-2 text-xs flex items-center justify-center gap-1.5`}>
                      <PixelRoseIcon size={20} />
                      <span>โหวตวงนี้</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </main>
      )}

      {selectedBand && (
        <VoteModal band={selectedBand}
          onClose={() => setSelectedBand(null)}
          onVoteCompleted={(r) => { if (r.message) setToast(r.message); }} />
      )}

      {/* ════════ FOOTER ════════ */}
      <footer className="mt-auto pt-4 pb-2 text-center">
        <div className="px-card p-3 inline-block mx-auto space-y-1.5 max-w-xs w-full text-center">
          <div className="text-[11px] font-semibold text-[var(--ink-muted)]">
            Idea by <span className="font-bold text-[var(--ink)]">Patcharapruek Srisuksomvan (Cheetar)</span>
          </div>
          <div className="text-[11px] font-semibold text-[var(--ink-muted)]">
            Made by <span className="font-bold text-[var(--ink)]">Ratthabhumin Muangham (Leon)</span>
          </div>
          <div>
            <span className="font-pixel text-[10px] px-2 py-0.5 border-[2px] border-[var(--border)] bg-[#FFE08A] text-[#1E1630] font-bold inline-block mr-1"
              style={{ boxShadow: '2px 2px 0 var(--shadow)' }}>
              SC69
            </span>
            <span className="font-pixel text-[10px] px-2 py-0.5 border-[2px] border-[var(--border)] bg-[#8EE2F8] text-[#1E1630] font-bold inline-block"
              style={{ boxShadow: '2px 2px 0 var(--shadow)' }}>
              SKT 14
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default AudiencePage;
