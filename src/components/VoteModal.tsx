import { useEffect, useRef, useState } from 'react';
import type { BandItem } from '../types';
import { ROSE_PRICE_THB, downloadCanvasAsPng, getConfiguredPromptPayId, renderPromptPayQrToCanvas } from '../lib/promptpay';
import { AUTO_APPROVE_MATCH_PCT } from '../lib/ocrMatcher';
import {
  decodeSlipImageFile,
  isRecipientMatchAutoApprovable,
  isRecipientMatchReviewable,
  runOcrOnSlip,
  type DecodedSlipResult,
  type OcrSlipResult,
} from '../lib/slipParser';
import { PixelArrowDownIcon, PixelRoseIcon } from './PixelIcons';

interface VoteModalProps {
  band: Pick<BandItem, 'id' | 'name' | 'image_url'>;
  onClose: () => void;
  onVoteCompleted: (result: { status: 'verified' | 'flagged'; message: string }) => void;
}

const QUICK = [1, 5, 10, 20];

function BlockRow() {
  const cols = ['#FF85A1','#FFE135','#5BC8F5','#7BE8C8','#FFCCD8','#C4B0FF','#FF85A1','#FFE135'];
  return (
    <div className="flex" aria-hidden="true">
      {cols.map((c, i) => <div key={i} className="flex-1 h-[6px]" style={{ background: c }} />)}
    </div>
  );
}

function Teeth({ color }: { color: string }) {
  return (
    <div className="flex gap-[3px] px-0.5 pb-0.5" aria-hidden="true">
      {Array(10).fill(null).map((_, i) => (
        <span key={i} className="w-[11px] h-[10px] border-[2px] border-[var(--border)] inline-block"
          style={{ background: color }} />
      ))}
    </div>
  );
}

export function VoteModal({ band, onClose, onVoteCompleted }: VoteModalProps) {
  const [rosesInput, setRosesInput] = useState('1');
  const [renderedQrKey, setRenderedQrKey] = useState<string | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const [slipFile, setSlipFile] = useState<File | null>(null);
  const [slipPreviewUrl, setSlipPreviewUrl] = useState<string | null>(null);
  const [decodingSlip, setDecodingSlip] = useState(false);
  const [runningOcr, setRunningOcr] = useState(false);
  const [decodedSlip, setDecodedSlip] = useState<DecodedSlipResult | null>(null);
  const [ocrResult, setOcrResult] = useState<OcrSlipResult | null>(null);
  const [slipError, setSlipError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitNotice, setSubmitNotice] = useState<{ kind: 'verified' | 'flagged'; text: string } | null>(null);

  const qrCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const slipScanIdRef = useRef(0);

  const parsedRoses = Math.max(1, Math.floor(Number(rosesInput) || 1));
  const amountThb = parsedRoses * ROSE_PRICE_THB;
  const promptpayId = getConfiguredPromptPayId();
  const qrKey = `${promptpayId}-${amountThb}`;
  const qrLoading = renderedQrKey !== qrKey;

  useEffect(() => {
    let cancelled = false;
    async function gen() {
      if (!qrCanvasRef.current) return;
      setQrError(null);
      try {
        await renderPromptPayQrToCanvas(qrCanvasRef.current, promptpayId, amountThb);
        if (!cancelled) setRenderedQrKey(qrKey);
      }
      catch (err) {
        if (!cancelled) {
          setQrError(err instanceof Error ? err.message : 'ไม่สามารถสร้าง QR PromptPay ได้');
        }
      }
    }
    void gen();
    return () => { cancelled = true; };
  }, [promptpayId, amountThb, qrKey]);

  useEffect(() => () => { if (slipPreviewUrl) URL.revokeObjectURL(slipPreviewUrl); }, [slipPreviewUrl]);

  const adj = (v: number) => { setRosesInput(String(Math.max(1, Math.min(10000, Math.floor(v))))); setSubmitError(null); };

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const scanId = ++slipScanIdRef.current;
    if (slipPreviewUrl) URL.revokeObjectURL(slipPreviewUrl);
    setSlipFile(file);
    setSlipPreviewUrl(URL.createObjectURL(file));
    setDecodedSlip(null);
    setOcrResult(null);
    setSlipError(null);
    setSubmitError(null);
    setSubmitNotice(null);
    setDecodingSlip(true);
    setRunningOcr(false);

    let decoded: DecodedSlipResult;
    try {
      decoded = await decodeSlipImageFile(file);
    } catch {
      decoded = {
        qrDecoded: false,
        transRef: '',
        rawPayload: '',
        bankCode: null,
        decodedAmount: null,
        isPromptPayPaymentQr: false,
        reason: 'image_decode_error',
      };
    } finally {
      if (scanId === slipScanIdRef.current) setDecodingSlip(false);
    }

    if (scanId !== slipScanIdRef.current) return;
    setDecodedSlip(decoded);

    // Only a parsed transfer-slip QR may proceed to OCR or submission.
    if (!decoded.qrDecoded || decoded.transRef.length < 6 || !decoded.rawPayload) {
      setSlipError('กรุณาอัปโหลดสลิปโอนเงินที่มีคิวอาร์สลิป PromptPay ที่ถูกต้องเท่านั้น');
      return;
    }

    // Run client-side OCR (tesseract.js tha+eng)
    setRunningOcr(true);
    try {
      const ocr = await runOcrOnSlip(file, amountThb);
      if (scanId !== slipScanIdRef.current) return;
      setOcrResult(ocr);
    } finally {
      if (scanId === slipScanIdRef.current) setRunningOcr(false);
    }
  };

  const currentOcrStatus = (result: OcrSlipResult | null) => {
    if (!result) return '';
    if (result.ocrFailed || result.ocrMatchPct <= 50) {
      return result.ocrRecipientMismatch
        ? 'บัญชีปลายทางไม่ตรง กรุณาใช้สลิปที่ถูกต้อง'
        : 'ตรวจสอบชื่อบัญชีไม่ได้ กรุณาใช้สลิปที่ชัดเจน';
    }
    if (result.ocrMatchPct < AUTO_APPROVE_MATCH_PCT) return 'ต้องตรวจสอบเพิ่มเติม ระบบจะส่งให้เจ้าหน้าที่ตรวจสอบ';
    if (!result.ocrReceiverNameMatched) {
      return result.ocrReceiverName
        ? 'บัญชีปลายทางไม่ตรง ระบบจะส่งให้เจ้าหน้าที่ตรวจสอบ'
        : 'อ่านบัญชีปลายทางไม่ชัด ระบบจะส่งให้เจ้าหน้าที่ตรวจสอบ';
    }
    const readAmount = result.ocrDetectedAmount ?? decodedSlip?.decodedAmount ?? null;
    if (readAmount === null) return 'อ่านยอดเงินไม่ได้ ระบบจะส่งให้เจ้าหน้าที่ตรวจสอบ';
    if (
      result.ocrDetectedAmount !== null &&
      decodedSlip?.decodedAmount !== null &&
      decodedSlip?.decodedAmount !== undefined &&
      Math.round(result.ocrDetectedAmount * 100) !== Math.round(decodedSlip.decodedAmount * 100)
    ) {
      return 'ยอดใน QR กับสลิปไม่ตรง ระบบจะส่งให้เจ้าหน้าที่ตรวจสอบ';
    }
    if (Math.round(readAmount * 100) < Math.round(amountThb * 100)) {
      return 'ยอดเงินไม่ตรง ระบบจะส่งให้เจ้าหน้าที่ตรวจสอบ';
    }
    return 'ตรวจสอบสลิปแล้ว';
  };
  const isAutoApprovalCandidate = (result: OcrSlipResult | null) =>
    isRecipientMatchAutoApprovable(result) &&
    currentOcrStatus(result) === 'ตรวจสอบสลิปแล้ว';

  const canSubmit =
    Boolean(slipFile) &&
    decodedSlip?.qrDecoded === true &&
    decodedSlip.transRef.length >= 6 &&
    Boolean(decodedSlip.rawPayload) &&
    !decodingSlip &&
    !runningOcr &&
    !submitting &&
    !slipError &&
    isRecipientMatchReviewable(ocrResult);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true); setSubmitError(null);
    try {
      const res = await fetch('/api/vote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bandId: band.id,
          roses: parsedRoses,
          amountThb,
          transRef: decodedSlip?.transRef ?? '',
          rawPayload: decodedSlip?.rawPayload ?? '',
          ocrMatchPct: ocrResult?.ocrMatchPct ?? 0,
          ocrDetectedAmount: ocrResult?.ocrDetectedAmount ?? null,
          ocrFailed: ocrResult?.ocrFailed ?? false,
          ocrRecipientMismatch: ocrResult?.ocrRecipientMismatch ?? false,
          ocrReceiverName: ocrResult?.ocrReceiverName ?? '',
          ocrReference: ocrResult?.ocrReference ?? '',
          ocrTimestamp: ocrResult?.ocrTimestamp || decodedSlip?.timestamp || '',
          ocrProvider: ocrResult?.ocrProvider ?? '',
          ocrReason: currentOcrStatus(ocrResult),
          ocrRawText: ocrResult?.ocrRawText ?? '',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { status?: string; message?: string; error?: string };
      if (!res.ok) {
        setSubmitError(data.error || 'ส่งข้อมูลไม่สำเร็จ กรุณาลองใหม่');
        return;
      }
      const kind = data.status === 'flagged' ? 'flagged' : 'verified';
      const text = data.message || (kind === 'verified' ? `ส่ง ${parsedRoses} ดอกให้วง ${band.name} สำเร็จ! 🌹` : 'รายการถูกส่งให้ทีมงานตรวจสอบแล้ว');
      setSubmitNotice({ kind, text });
      onVoteCompleted({ status: kind, message: text });
    } catch {
      setSubmitError('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาเช็กอินเทอร์เน็ต');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 p-2 sm:p-4"
      role="dialog" aria-modal="true" aria-labelledby="vote-modal-title">

      <div className="px-card w-full max-w-md max-h-[92dvh] overflow-y-auto animate-slide">
        <BlockRow />

        <div className="p-4 space-y-3.5">
          {/* Header */}
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0">
              <div className="relative shrink-0">
                <img src={band.image_url || '/bands/band-1.svg'} alt={band.name}
                  className="w-12 h-12 border-[3px] border-[var(--border)] object-cover bg-white"
                  style={{ boxShadow: '3px 3px 0 var(--shadow)' }} />
                {/* Rose corner badge */}
                <span className="absolute -top-2 -right-2 w-7 h-7 border-[2px] border-[var(--border)] bg-[var(--pink)] flex items-center justify-center"
                  style={{ boxShadow: '2px 2px 0 var(--shadow)' }}>
                  <PixelRoseIcon size={20} />
                </span>
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold" style={{ color: 'var(--ink-muted)' }}>ส่งดอกกุหลาบให้วง</p>
                <h2 id="vote-modal-title" className="text-[16px] font-bold truncate">{band.name}</h2>
              </div>
            </div>
            <button type="button" onClick={onClose} aria-label="ปิด"
              className="px-btn px-btn-white min-h-[44px] min-w-[44px] px-3 text-sm shrink-0">ปิด ✕</button>
          </div>

          {submitNotice ? (
            <div className="space-y-3">
              <div className="px-card overflow-hidden">
                <div className={`h-[6px] ${submitNotice.kind === 'verified' ? 'bg-[#7BE8C8]' : 'bg-[#FFE135]'}`} />
                <div className="p-4 text-center space-y-2">
                  <div className="text-4xl">{submitNotice.kind === 'verified' ? '🌹' : '📋'}</div>
                  <p className="font-pixel text-[13px]">{submitNotice.kind === 'verified' ? 'โหวตสำเร็จ!' : 'ส่งรายการให้ทีมงานแล้ว'}</p>
                  <p className="text-sm" style={{ color: 'var(--ink-muted)' }}>{submitNotice.text}</p>
                </div>
                <Teeth color={submitNotice.kind === 'verified' ? '#7BE8C8' : '#FFE135'} />
              </div>
              <button type="button" onClick={onClose}
                className="px-btn px-btn-pink w-full min-h-[44px] text-sm">🏠 กลับไปหน้าผลโหวต</button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3">

              {/* ── STEP 1 ── */}
              <div className="px-card overflow-hidden">
                <div className="h-[5px] bg-[#FFCCD8]" />
                <div className="p-3 space-y-2.5">
                  <div className="flex items-center gap-2 text-[11px] font-bold">
                    <span className="w-6 h-6 border-[3px] border-[var(--border)] bg-[#FFCCD8] text-[#1A0B2E] flex items-center justify-center font-pixel"
                      style={{ boxShadow: '2px 2px 0 var(--shadow)' }}>1</span>
                    <span>เลือกจำนวนดอกกุหลาบ</span>
                    <span className="ml-auto font-normal" style={{ color: 'var(--ink-muted)' }}>1 ดอก = 5 บาท</span>
                  </div>

                  {/* Big rose above amount adjuster */}
                  <div className="flex justify-center py-1" aria-hidden="true">
                    <PixelRoseIcon size={64} />
                  </div>

                  <div className="flex items-center gap-2">
                    <button type="button" onClick={() => adj(parsedRoses - 1)} aria-label="ลด"
                      className="px-btn px-btn-pink min-h-[44px] min-w-[44px] text-xl">−</button>
                    <input type="number" inputMode="numeric" min={1} max={10000} value={rosesInput}
                      onChange={(e) => {
                        const v = e.target.value;
                        if (v === '' || /^\d+$/.test(v)) {
                          setRosesInput(v);
                          setSubmitError(null);
                        }
                      }}
                      onBlur={() => { if (!rosesInput || Number(rosesInput) < 1) setRosesInput('1'); }}
                      className="px-input flex-1 min-h-[44px] text-center text-lg font-pixel px-2" />
                    <button type="button" onClick={() => adj(parsedRoses + 1)} aria-label="เพิ่ม"
                      className="px-btn px-btn-blue min-h-[44px] min-w-[44px] text-xl">+</button>
                  </div>

                  <div className="grid grid-cols-4 gap-1.5">
                    {QUICK.map(qty => {
                      const active = parsedRoses === qty;
                      return (
                        <button key={qty} type="button" onClick={() => adj(qty)}
                          className={`px-btn min-h-[44px] text-xs font-bold ${active ? 'px-btn-pink' : 'px-btn-white'}`}>
                          {qty}<br /><span className="text-[10px] font-normal">ดอก</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex justify-between items-center pt-1.5 border-t-[2px] border-dashed border-[var(--border)]/30 text-sm">
                    <span className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--ink-muted)' }}>
                      <PixelRoseIcon size={22} /> ยอดโอน ({parsedRoses} ดอก)
                    </span>
                    <span className="font-pixel font-bold text-[20px]" style={{ color: 'var(--pink-deep)' }}>
                      {amountThb.toLocaleString('th-TH')} ฿
                    </span>
                  </div>
                </div>
              </div>

              {/* ── STEP 2 ── */}
              <div className="px-card overflow-hidden">
                <div className="h-[5px] bg-[#B8E8FF]" />
                <div className="p-3 flex flex-col items-center gap-2.5">
                  <div className="w-full flex items-center gap-2 text-[11px] font-bold">
                    <span className="w-6 h-6 border-[3px] border-[var(--border)] bg-[#B8E8FF] text-[#1A0B2E] flex items-center justify-center font-pixel"
                      style={{ boxShadow: '2px 2px 0 var(--shadow)' }}>2</span>
                    <span>สแกน PromptPay แล้วโอนเงิน</span>
                    <span className="ml-auto font-pixel text-[11px] px-2 py-0.5 border-[2px] border-[var(--border)] bg-[#B8E8FF] text-[#1A0B2E]"
                      style={{ boxShadow: '2px 2px 0 var(--shadow)' }}>{amountThb} ฿</span>
                  </div>

                  <div className="p-4 border-[3px] border-[var(--border)]"
                    style={{ backgroundColor: '#FFFFFF', boxShadow: '3px 3px 0 var(--shadow)' }}>
                    <canvas key={qrKey} ref={qrCanvasRef} className={qrLoading ? 'opacity-40' : ''} />
                    {qrError && <p className="text-xs text-red-600 mt-1 text-center">{qrError}</p>}
                  </div>

                  <div className="w-full flex items-center justify-between gap-2">
                    <p className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>ยอดเงินถูกล็อกใน QR ✅</p>
                    <button type="button"
                      onClick={() => { if (qrCanvasRef.current) downloadCanvasAsPng(qrCanvasRef.current, `promptpay-${parsedRoses}roses.png`); }}
                      disabled={qrLoading || Boolean(qrError)}
                      className="px-btn px-btn-blue min-h-[44px] px-3 text-xs shrink-0">บันทึก QR 💾</button>
                  </div>
                </div>
              </div>

              {/* Arrow Indicator prompting user to proceed to upload slip */}
              {!slipFile && (
                <div className="flex flex-col items-center justify-center -my-1 animate-bounce py-0.5 select-none" aria-hidden="true">
                  <div className="px-1.5 py-0.5 border-[2px] border-[var(--border)] bg-[#FFE135] text-[#1A0B2E] text-[10px] font-bold flex items-center gap-1 shadow-[2px_2px_0_var(--shadow)]">
                    <span>โอนเงินแล้ว กดอัปโหลดสลิปด้านล่าง</span>
                    <PixelArrowDownIcon size={12} />
                  </div>
                  <PixelArrowDownIcon size={18} className="text-[#1A0B2E] dark:text-[#FFE135] mt-0.5" />
                </div>
              )}

              {/* ── STEP 3 ── */}
              <div className="px-card overflow-hidden">
                <div className="h-[5px] bg-[#FFE135]" />
                <div className="p-3 space-y-2.5">
                  <div className="flex items-center gap-2 text-[11px] font-bold">
                    <span className="w-6 h-6 border-[3px] border-[var(--border)] bg-[#FFE135] text-[#1A0B2E] flex items-center justify-center font-pixel"
                      style={{ boxShadow: '2px 2px 0 var(--shadow)' }}>3</span>
                    <span>แนบสลิปโอนเงิน</span>
                  </div>

                  <input ref={fileInputRef} type="file" accept="image/*" onChange={handleFile} className="sr-only" />
                  <button type="button" onClick={() => fileInputRef.current?.click()}
                    className="px-btn px-btn-white w-full min-h-[44px] text-sm flex items-center justify-center gap-2">
                    📎 {slipFile ? 'เปลี่ยนรูปสลิป' : 'อัปโหลดสลิปโอนเงิน'}
                  </button>

                  {slipPreviewUrl && (
                    <div className="px-inset p-2.5 flex items-center gap-3">
                      <img src={slipPreviewUrl} alt="ตัวอย่างสลิป"
                        className="w-11 h-14 object-cover border-[3px] border-[var(--border)] shrink-0"
                        style={{ boxShadow: '2px 2px 0 var(--shadow)' }} />
                      <div className="min-w-0 flex-1 text-xs space-y-1">
                        <p className="font-semibold truncate">{slipFile?.name}</p>
                        {decodingSlip ? (
                          <p className="font-semibold" style={{ color: 'var(--ink-muted)' }}>🔍 กำลังอ่าน Mini-QR บนสลิป...</p>
                        ) : slipError ? (
                          <p className="text-red-600 dark:text-red-300 font-bold">❌ {slipError}</p>
                        ) : decodedSlip?.isPromptPayPaymentQr ? (
                          <p className="text-amber-700 dark:text-amber-300 font-bold">
                            ❌ ไม่ใช่สลิปโอนเงิน กรุณาอัปโหลดสลิปที่ถูกต้อง
                          </p>
                        ) : decodedSlip?.qrDecoded ? (
                          <p className="text-emerald-700 dark:text-emerald-300 font-bold">✅ อ่าน Mini-QR สำเร็จ</p>
                        ) : decodedSlip ? (
                          <p className="text-amber-700 dark:text-amber-300 font-bold">
                            QR: {decodedSlip.reason ?? 'qr_not_found'} • ส่งตรวจสอบได้
                          </p>
                        ) : null}

                        {runningOcr ? (
                          <p className="font-semibold" style={{ color: 'var(--blue-deep)' }}>
                            🔎 กำลังอ่านชื่อบัญชีและยอดเงิน (OCR)...
                          </p>
                        ) : ocrResult && !slipError ? (
                          <p className="text-[11px] font-bold" style={{
                            color: isAutoApprovalCandidate(ocrResult)
                              ? '#15803d'
                              : isRecipientMatchReviewable(ocrResult)
                                ? '#b45309'
                                : '#dc2626',
                          }}>
                            {currentOcrStatus(ocrResult)}
                            {(ocrResult.ocrDetectedAmount ?? decodedSlip?.decodedAmount) !== null &&
                              (ocrResult.ocrDetectedAmount ?? decodedSlip?.decodedAmount) !== undefined
                              ? ` • ยอด ${Number(ocrResult.ocrDetectedAmount ?? decodedSlip?.decodedAmount).toLocaleString('th-TH')} ฿`
                              : ''}
                          </p>
                        ) : null}
                      </div>
                    </div>
                  )}

                  {submitError && (
                    <div role="alert" className="px-card p-2.5 border-red-500 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 text-xs font-bold">
                      ❌ {submitError}
                    </div>
                  )}

                  <button type="submit" disabled={!canSubmit}
                    className="px-btn px-btn-pink w-full min-h-[46px] text-sm flex items-center justify-center gap-2">
                    <PixelRoseIcon size={22} />
                    <span>
                      {decodingSlip
                        ? 'กำลังอ่าน QR...'
                        : runningOcr
                          ? 'กำลังตรวจสอบสลิป (OCR)...'
                          : submitting
                            ? 'กำลังส่งข้อมูล...'
                            : `ยืนยันส่ง ${parsedRoses} ดอก (${amountThb} บาท)`}
                    </span>
                  </button>
                </div>
                <Teeth color="#FF85A1" />
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
