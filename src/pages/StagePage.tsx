import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { ScoresResponse } from '../types';
import { renderUrlQrToCanvas } from '../lib/promptpay';
import { PixelCrownIcon, PixelMusicNoteIcon, PixelRoseIcon } from '../components/PixelIcons';

const STAGE_KEY = 'stage_passcode_ok';
const EXPECTED = (import.meta.env.VITE_STAGE_PASSCODE as string | undefined)?.trim() || 'roseprogress12345';

function AnimatedCounter({ value }: { value: number }) {
  const [display, setDisplay] = useState(value);
  const prev = useRef(value);
  useEffect(() => {
    const start = prev.current; if (start === value) return;
    const t0 = performance.now(); const dur = 550; let raf = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / dur);
      const e = 1 - Math.pow(1 - t, 3);
      setDisplay(Math.round(start + (value - start) * e));
      if (t < 1) { raf = requestAnimationFrame(step); } else { prev.current = value; }
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <span>{display.toLocaleString('th-TH')}</span>;
}

export function StagePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const isGreen = searchParams.get('bg') === 'green';

  const [unlocked, setUnlocked] = useState(() => { try { return sessionStorage.getItem(STAGE_KEY) === '1'; } catch { return false; } });
  const [input, setInput] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [data, setData] = useState<ScoresResponse | null>(null);
  const [scoresVisible, setScoresVisible] = useState(true);
  const [ts, setTs] = useState('--:--:--');
  const qrRef = useRef<HTMLCanvasElement | null>(null);

  const unlock = (e: React.FormEvent) => {
    e.preventDefault();
    if (input.trim() === EXPECTED) {
      setUnlocked(true); setErr(null);
      try { sessionStorage.setItem(STAGE_KEY, '1'); } catch { /* ok */ }
    } else { setErr('รหัสผ่านไม่ถูกต้อง'); }
  };

  const fetch_ = useCallback(async () => {
    try {
      const res = await fetch('/api/scores'); if (!res.ok) return;
      const j = (await res.json()) as ScoresResponse; setData(j);
      setTs(new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }));
    } catch { /* keep prev */ }
  }, []);

  useEffect(() => {
    if (!unlocked) return;
    let timer: number | undefined;
    const startPolling = () => {
      if (document.hidden || timer !== undefined) return;
      void fetch_();
      timer = window.setInterval(() => void fetch_(), 4000);
    };
    const stopPolling = () => {
      if (timer === undefined) return;
      window.clearInterval(timer);
      timer = undefined;
    };
    const onVisibilityChange = () => {
      if (document.hidden) stopPolling();
      else startPolling();
    };

    startPolling();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      stopPolling();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [unlocked, fetch_]);

  useEffect(() => {
    if (!unlocked || !qrRef.current) return;
    void renderUrlQrToCanvas(qrRef.current, `${window.location.origin}/`, 180);
  }, [unlocked, isGreen]);

  if (!unlocked) {
    return (
      <div style={{ background: 'linear-gradient(135deg,#FDE8F0 0%,#E0F5FF 100%)', minHeight: '100dvh' }}
        className="flex items-center justify-center p-4">
        <form onSubmit={unlock} className="px-card w-full max-w-sm overflow-hidden">
          {/* rainbow top */}
          <div className="flex h-[7px]">
            {['#FF85A1','#FFE135','#5BC8F5','#7BE8C8'].map((c,i)=><div key={i} className="flex-1" style={{background:c}} />)}
          </div>
          <div className="p-5 space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 border-[3px] border-[var(--border)] bg-[var(--pink)] flex items-center justify-center shrink-0"
                style={{ boxShadow: '3px 3px 0 var(--shadow)' }}>
                <PixelMusicNoteIcon size={22} />
              </div>
              <div>
                <h1 className="font-pixel text-[13px]">หน้าจอคะแนนบนเวที</h1>
                <p className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>สำหรับทีมงาน AV เท่านั้น 🎬</p>
              </div>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="sp" className="block text-xs font-bold">กรอกรหัสผ่าน</label>
              <input id="sp" type="password" value={input} onChange={e => setInput(e.target.value)}
                placeholder="รหัสผ่าน..." className="px-input w-full min-h-[44px] px-3" autoFocus />
            </div>
            {err && <p className="text-xs font-bold" style={{ color: 'var(--pink)' }}>{err}</p>}
            <button type="submit" className="px-btn px-btn-pink w-full min-h-[44px]">🔓 ปลดล็อกหน้าจอเวที</button>
          </div>
        </form>
      </div>
    );
  }

  const bgStyle = isGreen
    ? { background: '#00FF00' }
    : { background: '#141022' };

  const bands = data?.bands ?? [];
  const totalR = bands.reduce((s, b) => s + b.total_roses, 0);
  const displayedBands = scoresVisible
    ? bands
    : [...bands].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  const status = data?.event.status ?? 'waiting';
  const statusCfg = {
    open:    { text: '🌸 กำลังเปิดโหวต',   bg: '#FF4D8D', color: '#1E1630' },
    closed:  { text: '🏁 ปิดรับโหวตแล้ว',  bg: '#FFA6BE', color: '#1E1630' },
    waiting: { text: '⏳ รอเปิดระบบโหวต',  bg: '#FFE08A', color: '#1E1630' },
  }[status];

  return (
    <div style={{ ...bgStyle, minHeight: '100dvh', color: '#F8F7FC' }} className="p-2 sm:p-3 lg:p-4 flex flex-col gap-3">

      {/* Compact Landscape Header */}
      <header className="w-full px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3"
        style={{ background: '#1D1733', border: '2px solid #8EE2F8' }}>
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 border-2 border-[#8EE2F8] bg-[#FFA6BE] flex items-center justify-center shrink-0">
            <PixelMusicNoteIcon size={20} />
          </div>
          <div className="min-w-0">
            <h1 className="font-pixel text-[14px] sm:text-[18px] leading-tight text-white truncate">
              {data?.event.event_title ?? 'โหวตวงดนตรีขวัญใจมหาชน'}
            </h1>
            <p className="text-xs" style={{ color: '#CDEFFB' }}>
              {scoresVisible
                ? <>รวม <span className="font-pixel" style={{ color: '#FFA6BE' }}>{totalR.toLocaleString('th-TH')}</span> ดอก • </>
                : 'คะแนนถูกซ่อน • '}
              อัปเดต {ts}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-pixel text-[11px] px-2.5 py-1 border-2 border-[#1E1630] inline-block"
            style={{ background: statusCfg.bg, color: statusCfg.color }}>
            {statusCfg.text}
          </span>
          <button type="button"
            onClick={() => setSearchParams(isGreen ? { bg: 'dark' } : { bg: 'green' })}
            style={{ border: '2px solid #8EE2F8', background: '#132844', color: '#8EE2F8', borderRadius: 0, fontWeight: 700, cursor: 'pointer', padding: '6px 10px', fontSize: '11px' }}>
            {isGreen ? '🌙 พื้นหลังมืด' : '🟩 Chroma Green'}
          </button>
          <button type="button"
            onClick={() => setScoresVisible((visible) => !visible)}
            aria-pressed={!scoresVisible}
            style={{ border: '2px solid #8EE2F8', background: scoresVisible ? '#132844' : '#FFA6BE', color: scoresVisible ? '#8EE2F8' : '#1E1630', borderRadius: 0, fontWeight: 700, cursor: 'pointer', padding: '6px 10px', fontSize: '11px' }}>
            {scoresVisible ? 'ซ่อนคะแนน' : 'แสดงคะแนน'}
          </button>
        </div>
      </header>

      {/* Compact Landscape Scoreboard + QR */}
      <div className="w-full flex-1 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_clamp(220px,22vw,280px)] gap-3 items-start">

        <section aria-label={scoresVisible ? 'อันดับคะแนนวงดนตรี' : 'รายชื่อวงดนตรี'} className="space-y-3">
          {displayedBands.map((band, idx) => {
            const isLeader = scoresVisible && idx === 0 && band.total_roses > 0;

            return (
              <div
                key={band.id}
                className="flex min-w-0 items-center gap-3"
              >
                {scoresVisible && (
                  <div
                    className="flex shrink-0 items-center gap-1 border px-2 py-1"
                    style={{ background: 'rgba(29, 23, 51, 0.82)', borderColor: 'rgba(255, 166, 190, 0.7)' }}
                  >
                    <PixelRoseIcon size={17} />
                    <span className="font-pixel text-sm sm:text-base font-bold" style={{ color: '#FFA6BE', textShadow: '1px 1px 0 #070412' }}>
                      <AnimatedCounter value={band.total_roses} />
                    </span>
                  </div>
                )}

                <img
                  src={band.image_url || '/bands/band-1.svg'}
                  alt={band.name}
                  className="h-12 w-12 sm:h-14 sm:w-14 xl:h-16 xl:w-16 2xl:h-20 2xl:w-20 object-cover shrink-0"
                />
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  {isLeader && <PixelCrownIcon size={20} />}
                  <h2
                    className="font-pixel truncate text-xs sm:text-sm xl:text-base font-bold leading-snug text-white"
                    style={{ textShadow: '-1px -1px 0 #070412, 1px -1px 0 #070412, -1px 1px 0 #070412, 1px 1px 0 #070412, 2px 2px 0 #070412' }}
                  >
                    {band.name}
                  </h2>
                </div>
              </div>
            );
          })}
        </section>

        {/* Compact QR Card */}
        <aside className="w-full lg:sticky lg:top-3 p-2.5 flex flex-col items-center text-center gap-2"
          style={{ background: '#1D1733', border: '2px solid #FFA6BE' }}>
          <div className="flex items-center gap-1.5 font-pixel text-[12px]" style={{ color: '#FFA6BE' }}>
            <PixelRoseIcon size={18} /> สแกนเพื่อโหวต!
          </div>
          <div className="max-w-full p-1.5 bg-white border-2 border-[#8EE2F8]">
            <canvas ref={qrRef} className="block h-auto max-w-full" />
          </div>
          <p className="font-bold text-xs text-white">ส่งดอกกุหลาบให้วงโปรด</p>
          <span className="font-pixel text-[10px] px-2.5 py-1 border-2 border-[#8EE2F8] inline-block"
            style={{ background: '#132844', color: '#8EE2F8' }}>
            1 ดอก = 5 บาท
          </span>
        </aside>
      </div>
    </div>
  );
}

export default StagePage;
