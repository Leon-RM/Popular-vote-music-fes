import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AdminOverviewResponse,
  BandItem,
  EventStatus,
  VoteRecord,
  VoteStatus,
} from '../types';
import {
  clearQrConfig,
  extractMerchantQrTemplate,
  getSavedQrConfig,
  normalizePromptPayReceiverId,
  saveQrConfig,
  type PromptPayConfig,
} from '../lib/promptpay';

function getThaiReasonLabel(vote: VoteRecord): string {
  const reasonCode = vote.review_reason?.split('|', 1)[0] ?? null;
  switch (reasonCode) {
    case 'ocr_verified':
      return 'ยืนยันอัตโนมัติ';
    case 'partial_match':
      return 'ชื่อตรงบางส่วน';
    case 'no_match':
      return 'ไม่พบชื่อบัญชี';
    case 'recipient_mismatch':
      return 'บัญชีปลายทางไม่ตรง';
    case 'recipient_unconfirmed':
      return 'อ่านบัญชีปลายทางไม่ชัด';
    case 'amount_low':
      return 'ยอดเงินไม่ตรง';
    case 'amount_mismatch':
      return 'ยอดเงินไม่ตรง';
    case 'amount_null':
      return 'อ่านยอดไม่ได้';
    case 'ocr_failed':
      return 'OCR อ่านไม่ได้';
    case 'promptpay_qr':
      return 'PromptPay QR';
    case 'no_qr':
      return 'QR ไม่ชัด';
    case 'ref_mismatch':
      return 'Ref ไม่ตรง';
    case 'cash_booth':
      return 'หน้างาน';
    case 'admin_approved':
      return 'อนุมัติโดยแอดมิน';
    case 'admin_rejected':
      return 'ยกเลิกโดยแอดมิน';
    default:
      if (vote.trans_ref.startsWith('CASH-')) return 'หน้างาน';
      if (vote.status === 'verified') return 'ยืนยันอัตโนมัติ';
      if (vote.status === 'flagged') return 'รอตรวจสอบ';
      return 'ยกเลิก';
  }
}

function getReviewDiagnosticLines(vote: VoteRecord): string[] {
  const reasonParts = vote.review_reason?.split('|') ?? [];
  if (reasonParts.length < 2) return [];
  const fields = new Map(
    reasonParts.slice(1)
      .map((part) => {
        const separator = part.indexOf('=');
        return separator < 0
          ? null
          : [part.slice(0, separator), part.slice(separator + 1)] as const;
      })
      .filter((entry): entry is readonly [string, string] => entry !== null),
  );
  const readAmount = fields.get('ra') ?? fields.get('read');
  const ocrAmount = fields.get('oa') ?? fields.get('ocr_amount');
  const qrAmount = fields.get('qa') ?? fields.get('qr_amount');
  const expectedReceiver = fields.get('en');
  const readReceiver = fields.get('rn');
  const clientRef = fields.get('cl') ?? fields.get('client_ref');
  const qrRef = fields.get('qr') ?? fields.get('qr_ref');
  const ocrRef = fields.get('or') ?? fields.get('ocr_ref');
  const provider = fields.get('p') ?? fields.get('provider');
  const qrProvider = fields.get('qp') ?? fields.get('qr_provider');
  const timestamp = fields.get('t') ?? fields.get('time');
  const matchPct = fields.get('mp');
  const details: string[] = [];

  if (readAmount && readAmount !== '?') {
    details.push(`คาดหวัง ${vote.amount_thb} ฿ : อ่านได้ ${readAmount} ฿`);
  } else {
    details.push(`คาดหวัง ${vote.amount_thb} ฿ : อ่านยอดไม่ได้`);
  }
  if (expectedReceiver) {
    details.push(`คาดหวังบัญชี: ${expectedReceiver}`);
    details.push(
      `อ่านได้บัญชี: ${readReceiver && readReceiver !== '?' ? readReceiver : 'ไม่ชัด'}`,
    );
  }
  if (matchPct) details.push(`คะแนนตรวจสอบ: ${matchPct}%`);
  if (qrRef && qrRef !== '?') details.push(`เลขอ้างอิง QR: ${qrRef}`);
  if (ocrRef && ocrRef !== '?' && ocrRef !== qrRef) details.push(`เลขอ้างอิง OCR: ${ocrRef}`);
  if (clientRef && clientRef !== '?' && clientRef !== qrRef) {
    details.push(`เลขอ้างอิงที่ส่งมา: ${clientRef}`);
  }
  if (
    ocrAmount && ocrAmount !== '?' &&
    qrAmount && qrAmount !== '?' &&
    ocrAmount !== qrAmount
  ) {
    details.push(`OCR ${ocrAmount} ฿ / QR ${qrAmount} ฿`);
  }
  if (clientRef && clientRef !== '?' && qrRef && qrRef !== '?' && clientRef !== qrRef) {
    details.push(`Ref แอป ${clientRef} / QR ${qrRef}`);
  } else if (ocrRef && ocrRef !== '?' && qrRef && ocrRef !== qrRef) {
    details.push(`Ref OCR ${ocrRef} / QR ${qrRef}`);
  }
  if (provider && provider !== '?') details.push(`ธนาคาร/แอป: ${provider}`);
  if (qrProvider && qrProvider !== '?' && qrProvider !== provider) {
    details.push(`ธนาคาร/แอปจาก QR: ${qrProvider}`);
  }
  if (timestamp && timestamp !== '?') details.push(`เวลา ${timestamp}`);
  return details;
}
import { useTheme } from '../lib/theme';
import { ThemeToggle } from '../components/ThemeToggle';
import {
  PixelMusicNoteIcon,
  PixelRefreshIcon,
  PixelRoseIcon,
} from '../components/PixelIcons';

const ADMIN_PASSCODE_KEY = 'admin_passcode';
const BAND_ICON_PRESETS = [
  '/bands/band-1.svg',
  '/bands/band-2.svg',
  '/bands/band-3.svg',
  '/bands/band-4.svg',
  '/bands/band-5.svg',
  '/bands/band-6.svg',
];



export function AdminPage() {
  const { theme, toggleTheme } = useTheme();
  const [passcode, setPasscode] = useState<string>(() => {
    try {
      return sessionStorage.getItem(ADMIN_PASSCODE_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [passcodeInput, setPasscodeInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authenticating, setAuthenticating] = useState(false);

  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | VoteStatus>('all');
  const [loading, setLoading] = useState(false);
  const [processingVoteIds, setProcessingVoteIds] = useState<Set<string>>(() => new Set());
  const [pendingActions, setPendingActions] = useState<Set<string>>(() => new Set());
  const pendingActionsRef = useRef(new Set<string>());
  const processingVoteIdsRef = useRef(new Set<string>());
  const inFlightMutationCountRef = useRef(0);
  const deferredOverviewRef = useRef<{
    code: string;
    filter: 'all' | VoteStatus;
    eventId: number | null;
  } | null>(null);
  const overviewRequestIdRef = useRef(0);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Event form state
  const [eventTitleInput, setEventTitleInput] = useState('');

  // QR / Biller Config state
  const [qrConfig, setQrConfig] = useState<PromptPayConfig>(() => getSavedQrConfig());
  const [qrRawInput, setQrRawInput] = useState('');
  const [qrScanNotice, setQrScanNotice] = useState<string | null>(null);
  const qrImageInputRef = useRef<HTMLInputElement | null>(null);

  // Cash booth mode state
  const [cashBandId, setCashBandId] = useState('');
  const [cashRoses, setCashRoses] = useState('1');
  const [cashNote, setCashNote] = useState('');

  // Add / Edit / Delete band state
  const [newBandName, setNewBandName] = useState('');
  const [newBandTagline, setNewBandTagline] = useState('');
  const [newBandImage, setNewBandImage] = useState('/bands/band-1.svg');
  const [newBandSort, setNewBandSort] = useState('10');
  const [editingBand, setEditingBand] = useState<BandItem | null>(null);
  const [confirmDeleteBandId, setConfirmDeleteBandId] = useState<string | null>(null);

  // Multi-event state
  const [viewingEventId, setViewingEventId] = useState<number | null>(null);
  const [newEventTitle, setNewEventTitle] = useState('');
  const [confirmArchive, setConfirmArchive] = useState(false);

  const runPendingAction = async (key: string, action: () => Promise<void>) => {
    if (pendingActionsRef.current.has(key)) return;
    pendingActionsRef.current.add(key);
    setPendingActions((current) => new Set(current).add(key));
    try {
      await action();
    } catch (error) {
      setBanner({
        kind: 'err',
        text: error instanceof Error ? error.message : 'เกิดข้อผิดพลาดในการดำเนินการ',
      });
    } finally {
      pendingActionsRef.current.delete(key);
      setPendingActions((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    }
  };

  const fetchOverview = useCallback(
    async (code: string, filter: 'all' | VoteStatus, eventId: number | null = viewingEventId) => {
      if (inFlightMutationCountRef.current > 0) {
        deferredOverviewRef.current = { code, filter, eventId };
        setLoading(true);
        return true;
      }

      const requestId = ++overviewRequestIdRef.current;
      setLoading(true);
      try {
        const qs = new URLSearchParams({ status: filter });
        if (eventId !== null) qs.set('eventId', String(eventId));
        const res = await fetch(`/api/admin/overview?${qs.toString()}`, {
          headers: { 'x-admin-passcode': code },
          cache: 'no-store',
        });
        if (res.status === 401) {
          try {
            sessionStorage.removeItem(ADMIN_PASSCODE_KEY);
          } catch {
            // ignore
          }
          setPasscode('');
          setOverview(null);
          setAuthError('รหัสผ่านผู้ดูแลไม่ถูกต้อง');
          return false;
        }
        if (!res.ok) {
          const errData = (await res.json().catch(() => ({}))) as { error?: string };
          const errMsg = errData.error || `เซิร์ฟเวอร์ตอบกลับรหัส ${res.status}`;
          setAuthError(errMsg);
          throw new Error(errMsg);
        }
        const json = (await res.json()) as AdminOverviewResponse;
        if (requestId !== overviewRequestIdRef.current) return true;
        if (inFlightMutationCountRef.current > 0) {
          deferredOverviewRef.current = { code, filter, eventId };
          return true;
        }
        setOverview(json);
        if (json.event) {
          setEventTitleInput(json.event.event_title);
        }
        if (json.bands.length > 0 && !json.bands.some((b) => b.id === cashBandId)) {
          setCashBandId(json.bands[0].id);
        }
        return true;
      } catch (err: unknown) {
        const msg =
          err instanceof Error ? err.message : 'ไม่สามารถเชื่อมต่อระบบหลังบ้านได้';
        setAuthError(msg);
        setBanner({ kind: 'err', text: msg });
        return false;
      } finally {
        if (requestId === overviewRequestIdRef.current && inFlightMutationCountRef.current === 0) {
          setLoading(false);
        }
      }
    },
    [cashBandId, viewingEventId],
  );

  const finishMutation = () => {
    inFlightMutationCountRef.current -= 1;
    if (inFlightMutationCountRef.current === 0 && deferredOverviewRef.current) {
      const pending = deferredOverviewRef.current;
      deferredOverviewRef.current = null;
      void fetchOverview(pending.code, pending.filter, pending.eventId);
    }
  };

  useEffect(() => {
    if (passcode) {
      void fetchOverview(passcode, statusFilter);
    }
  }, [passcode, statusFilter, fetchOverview]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const candidate = passcodeInput.trim();
    if (!candidate) return;
    setAuthenticating(true);
    setAuthError(null);
    const ok = await fetchOverview(candidate, statusFilter);
    setAuthenticating(false);
    if (ok) {
      setPasscode(candidate);
      try {
        sessionStorage.setItem(ADMIN_PASSCODE_KEY, candidate);
      } catch {
        // ignore
      }
    }
  };

  const handleLogout = () => {
    try {
      sessionStorage.removeItem(ADMIN_PASSCODE_KEY);
    } catch {
      // ignore
    }
    setPasscode('');
    setPasscodeInput('');
    setOverview(null);
  };

  const updateEventSettings = async (nextStatus?: EventStatus) => {
    try {
      const payload: Record<string, unknown> = {};
      // Only send title if it changed
      const trimmedTitle = eventTitleInput.trim();
      if (trimmedTitle) {
        payload.event_title = trimmedTitle;
      }
      if (nextStatus) {
        payload.status = nextStatus;
      }

      const res = await fetch('/api/admin/event', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-passcode': passcode,
        },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setBanner({ kind: 'err', text: data.error || 'อัปเดตสถานะไม่สำเร็จ' });
        return;
      }
      setBanner({
        kind: 'ok',
        text: nextStatus
          ? nextStatus === 'open'
            ? 'เปิดโหวตเรียบร้อยแล้ว!'
            : nextStatus === 'closed'
              ? 'ปิดโหวตเรียบร้อยแล้ว'
              : 'ตั้งสถานะรอเปิดโหวตแล้ว'
          : 'บันทึกชื่อกิจกรรมเรียบร้อยแล้ว',
      });
      await fetchOverview(passcode, statusFilter);
    } catch {
      setBanner({ kind: 'err', text: 'เกิดข้อผิดพลาดในการบันทึก' });
    }
  };

  const handleAddCashVote = async (e: React.FormEvent) => {
    e.preventDefault();
    const roses = Math.floor(Number(cashRoses));
    if (!cashBandId || !Number.isInteger(roses) || roses < 1) {
      setBanner({ kind: 'err', text: 'กรุณาเลือกวงและกรอกจำนวนดอกกุหลาบให้ถูกต้อง' });
      return;
    }

    const res = await fetch('/api/admin/votes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-passcode': passcode,
      },
      body: JSON.stringify({ bandId: cashBandId, roses, note: cashNote.trim() }),
    });
    const data = (await res.json()) as { message?: string; error?: string };
    if (!res.ok) {
      setBanner({ kind: 'err', text: data.error || 'เพิ่มคะแนนหน้างานไม่สำเร็จ' });
      return;
    }
    setCashRoses('1');
    setCashNote('');
    setBanner({ kind: 'ok', text: data.message || 'เพิ่มคะแนนหน้างานแล้ว' });
    await fetchOverview(passcode, statusFilter);
  };

  const handleModerateVote = async (voteId: string, action: 'approve' | 'reject') => {
    const vote = overview?.votes.find((item) => item.id === voteId);
    if (!vote || processingVoteIdsRef.current.has(voteId)) return;
    const previousStatus = vote.status;
    const nextStatus: VoteStatus = action === 'approve' ? 'verified' : 'rejected';
    const applyStatus = (to: VoteStatus, rollback = false) => {
      setOverview((current) => {
        if (!current) return current;
        const existing = current.votes.find((item) => item.id === voteId);
        const from = existing?.status ?? (rollback ? nextStatus : previousStatus);
        const votes = current.votes.filter((item) => item.id !== voteId);
        if (rollback) {
          if (statusFilter === 'all' || statusFilter === previousStatus) {
            votes.push(vote);
            votes.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
          }
        } else if (statusFilter === 'all' || statusFilter === to) {
          votes.push(existing ? { ...existing, status: to } : { ...vote, status: to });
          votes.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
        }
        const summary = { ...current.summary };
        const adjustCount = (status: VoteStatus, amount: number) => {
          if (status === 'verified') summary.verifiedCount += amount;
          else if (status === 'flagged') summary.flaggedCount += amount;
          else summary.rejectedCount += amount;
        };
        if (from !== to) {
          adjustCount(from, -1);
          adjustCount(to, 1);
        }
        if (from === 'verified') {
          if (from !== to) {
            summary.verifiedRoses -= vote.roses;
            summary.verifiedThb -= vote.amount_thb;
          }
        }
        if (to === 'verified') {
          if (from !== to) {
            summary.verifiedRoses += vote.roses;
            summary.verifiedThb += vote.amount_thb;
          }
        }
        return { ...current, votes, summary };
      });
    };

    processingVoteIdsRef.current.add(voteId);
    inFlightMutationCountRef.current += 1;
    setProcessingVoteIds((current) => new Set(current).add(voteId));
    applyStatus(nextStatus);
    try {
      const res = await fetch('/api/admin/votes', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-passcode': passcode,
        },
        body: JSON.stringify({ voteId, action }),
      });
      const data = (await res.json()) as { message?: string; error?: string; vote?: VoteRecord };
      if (!res.ok) {
        applyStatus(previousStatus, true);
        setBanner({ kind: 'err', text: data.error || 'ดำเนินการไม่สำเร็จ' });
        return;
      }
      if (!data.vote) {
        throw new Error('เซิร์ฟเวอร์ไม่ได้ส่งข้อมูลรายการที่อัปเดตกลับมา');
      }
      const updatedVote = data.vote;
      setOverview((current) => current
        ? {
            ...current,
            votes: current.votes.map((item) => item.id === voteId ? updatedVote : item),
          }
        : current);
      setBanner({ kind: 'ok', text: data.message || 'อัปเดตรายการเรียบร้อยแล้ว' });
    } catch {
      applyStatus(previousStatus, true);
      setBanner({ kind: 'err', text: 'เกิดข้อผิดพลาดในการเชื่อมต่อ กรุณาลองใหม่' });
    } finally {
      processingVoteIdsRef.current.delete(voteId);
      setProcessingVoteIds((current) => {
        const next = new Set(current);
        next.delete(voteId);
        return next;
      });
      finishMutation();
    }
  };

  const handleExportCsv = async () => {
    try {
      const qs = overview?.event?.id ? `?eventId=${overview.event.id}` : '';
      const res = await fetch(`/api/admin/export${qs}`, {
        headers: { 'x-admin-passcode': passcode },
      });
      if (!res.ok) {
        setBanner({ kind: 'err', text: 'ส่งออก CSV ไม่สำเร็จ' });
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `popular-vote-slips-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      setBanner({ kind: 'err', text: 'ไม่สามารถส่งออกไฟล์ CSV ได้' });
    }
  };

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newEventTitle.trim();
    if (!title) return;
    try {
      const res = await fetch('/api/admin/event', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-passcode': passcode,
        },
        body: JSON.stringify({ event_title: title, archiveCurrent: true }),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        setBanner({ kind: 'err', text: data.error || 'สร้างกิจกรรมใหม่ไม่สำเร็จ' });
        return;
      }
      setNewEventTitle('');
      setViewingEventId(null);
      setConfirmArchive(false);
      setBanner({ kind: 'ok', text: data.message || 'สร้างกิจกรรมใหม่เรียบร้อยแล้ว' });
      await fetchOverview(passcode, statusFilter, null);
    } catch {
      setBanner({ kind: 'err', text: 'เกิดข้อผิดพลาดในการสร้างกิจกรรมใหม่' });
    }
  };

  const handleArchiveEvent = async () => {
    if (!overview?.event) return;
    try {
      const res = await fetch('/api/admin/event', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-passcode': passcode,
        },
        body: JSON.stringify({ id: overview.event.id, action: 'archive' }),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        setBanner({ kind: 'err', text: data.error || 'เก็บกิจกรรมเข้าคลังไม่สำเร็จ' });
        return;
      }
      setConfirmArchive(false);
      setViewingEventId(null);
      setBanner({ kind: 'ok', text: data.message || 'เก็บกิจกรรมเข้าคลังเรียบร้อยแล้ว' });
      await fetchOverview(passcode, statusFilter, null);
    } catch {
      setBanner({ kind: 'err', text: 'เกิดข้อผิดพลาดในการเก็บกิจกรรมเข้าคลัง' });
    }
  };

  const handleDeleteBand = async (bandId: string) => {
    const previousBand = overview?.bands.find((band) => band.id === bandId);
    if (!previousBand) return;
    inFlightMutationCountRef.current += 1;
    setOverview((current) => current
      ? { ...current, bands: current.bands.filter((band) => band.id !== bandId) }
      : current);
    try {
      const res = await fetch(`/api/admin/bands?id=${encodeURIComponent(bandId)}`, {
        method: 'DELETE',
        headers: { 'x-admin-passcode': passcode },
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'ลบวงดนตรีไม่สำเร็จ');
      }
      setConfirmDeleteBandId(null);
      setBanner({ kind: 'ok', text: data.message || 'ลบวงดนตรีเรียบร้อยแล้ว' });
      void fetchOverview(passcode, statusFilter);
    } catch (error) {
      setOverview((current) => {
        if (!current || current.bands.some((band) => band.id === bandId)) return current;
        return {
          ...current,
          bands: [...current.bands, previousBand].sort((a, b) => a.sort_order - b.sort_order),
        };
      });
      setBanner({
        kind: 'err',
        text: error instanceof Error ? error.message : 'เกิดข้อผิดพลาดในการลบวงดนตรี',
      });
    } finally {
      finishMutation();
    }
  };

  const handleCreateBand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBandName.trim()) return;
    const res = await fetch('/api/admin/bands', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-passcode': passcode,
      },
      body: JSON.stringify({
        name: newBandName.trim(),
        tagline: newBandTagline.trim(),
        image_url: newBandImage.trim() || '/bands/band-1.svg',
        sort_order: Number(newBandSort) || 99,
      }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setBanner({ kind: 'err', text: data.error || 'เพิ่มวงไม่สำเร็จ' });
      return;
    }
    setNewBandName('');
    setNewBandTagline('');
    setBanner({ kind: 'ok', text: 'เพิ่มวงดนตรีใหม่เรียบร้อยแล้ว' });
    await fetchOverview(passcode, statusFilter);
  };

  const handleUpdateBand = async (band: Partial<BandItem> & { id: string }) => {
    const previousBand = overview?.bands.find((item) => item.id === band.id);
    if (!previousBand) return;
    inFlightMutationCountRef.current += 1;
    const optimisticBand = { ...previousBand, ...band };
    setOverview((current) => current
      ? {
          ...current,
          bands: current.bands.map((item) => item.id === band.id ? optimisticBand : item),
        }
      : current);
    try {
      const res = await fetch('/api/admin/bands', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-passcode': passcode,
        },
        body: JSON.stringify(band),
      });
      const data = (await res.json()) as { error?: string; band?: BandItem };
      if (!res.ok) throw new Error(data.error || 'อัปเดตข้อมูลวงไม่สำเร็จ');
      if (!data.band) throw new Error('เซิร์ฟเวอร์ไม่ได้ส่งข้อมูลวงที่อัปเดตกลับมา');
      const updatedBand = data.band;
      setOverview((current) => current
        ? {
            ...current,
            bands: current.bands.map((item) => item.id === band.id ? updatedBand : item),
          }
        : current);
      setEditingBand(null);
      setBanner({ kind: 'ok', text: 'อัปเดตข้อมูลวงดนตรีแล้ว' });
    } catch (error) {
      setOverview((current) => current
        ? {
            ...current,
            bands: current.bands.map((item) => item.id === band.id ? previousBand : item),
          }
        : current);
      setBanner({
        kind: 'err',
        text: error instanceof Error ? error.message : 'เกิดข้อผิดพลาดในการบันทึกข้อมูลวง',
      });
    } finally {
      finishMutation();
    }
  };

  if (!passcode || !overview) {
    return (
      <div className="min-h-dvh flex items-center justify-center p-4">
        <form onSubmit={handleLogin} className="pixel-card w-full max-w-sm p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <PixelMusicNoteIcon size={22} />
              <h1 className="text-lg font-bold">หลังบ้านผู้ดูแลระบบ (/admin)</h1>
            </div>
            <ThemeToggle theme={theme} onToggle={toggleTheme} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="admin-passcode" className="block text-xs font-semibold">
              รหัสผ่านผู้ดูแล (Admin Passcode)
            </label>
            <input
              id="admin-passcode"
              type="password"
              value={passcodeInput}
              onChange={(e) => setPasscodeInput(e.target.value)}
              placeholder="กรอกรหัสผ่าน..."
              className="pixel-input w-full min-h-[44px] px-3 text-base"
              autoFocus
            />
          </div>
          {authError && (
            <p className="text-xs font-semibold text-red-600 dark:text-[#FF8FAB]">{authError}</p>
          )}
          <button
            type="submit"
            disabled={authenticating}
            className="pixel-btn w-full min-h-[44px] bg-[#FF8FAB] text-[#231942] font-bold text-sm"
          >
            {authenticating ? 'กำลังตรวจสอบ...' : 'เข้าสู่ระบบหลังบ้าน'}
          </button>
        </form>
      </div>
    );
  }

  const bandNameById = new Map(overview.bands.map((b) => [b.id, b.name]));
  const activeEvent = overview.event;
  const isViewingArchived = Boolean(activeEvent?.is_archived);
  const currentStatus = activeEvent?.status ?? 'waiting';
  const effectiveStatus = activeEvent?.effective_status ?? 'waiting';

  return (
    <div className="min-h-dvh max-w-5xl mx-auto p-3 sm:p-5 space-y-4 pb-12">
      {/* Header */}
      <header className="pixel-card p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <PixelMusicNoteIcon size={24} />
          <div>
            <h1 className="text-lg sm:text-xl font-bold">แผงควบคุมระบบโหวต</h1>
            <p className="text-xs text-[var(--ink-muted)]">
              สถานะจริงตอนนี้:{' '}
              <strong className="text-[var(--ink)]">
                {effectiveStatus === 'open'
                  ? 'เปิดโหวตอยู่'
                  : effectiveStatus === 'closed'
                    ? 'ปิดโหวตแล้ว'
                    : 'รอเปิดโหวต'}
              </strong>
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void fetchOverview(passcode, statusFilter)}
            disabled={loading}
            aria-busy={loading}
            className="pixel-btn min-h-[44px] px-3 bg-[var(--bg-card-alt)] text-xs font-bold flex items-center gap-1.5"
          >
            <PixelRefreshIcon size={15} className={loading ? 'animate-spin' : undefined} />
            <span>{loading ? 'กำลังรีเฟรช...' : 'รีเฟรช'}</span>
          </button>
          <ThemeToggle theme={theme} onToggle={toggleTheme} />
          <button
            type="button"
            onClick={handleLogout}
            className="pixel-btn min-h-[44px] px-3 bg-[var(--bg-card)] text-xs font-bold"
          >
            ออก
          </button>
        </div>
      </header>

      {banner && (
        <div
          className={`pixel-card p-3 text-xs font-semibold flex items-center justify-between gap-2 ${
            banner.kind === 'ok'
              ? 'bg-[#72EFDD]/30 dark:bg-[#64DFDF]/20'
              : 'bg-red-100 dark:bg-red-950/40 text-red-700 dark:text-red-300'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="underline">
            ปิด
          </button>
        </div>
      )}

      {/* Summary Cards */}
      <section className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="pixel-card p-3">
          <p className="text-xs text-[var(--ink-muted)]">ดอกกุหลาบยืนยันแล้ว</p>
          <p className="font-pixel text-xl font-bold mt-1 flex items-center gap-1.5">
            <PixelRoseIcon size={18} />
            <span>{overview.summary.verifiedRoses.toLocaleString('th-TH')}</span>
          </p>
        </div>
        <div className="pixel-card p-3">
          <p className="text-xs text-[var(--ink-muted)]">ยอดเงินรวม (บาท)</p>
          <p className="font-pixel text-xl font-bold mt-1">
            {overview.summary.verifiedThb.toLocaleString('th-TH')} ฿
          </p>
        </div>
        <div className="pixel-card p-3">
          <p className="text-xs text-[var(--ink-muted)]">สลิปรอตรวจสอบ</p>
          <p className="font-pixel text-xl font-bold mt-1 text-amber-600 dark:text-amber-300">
            {overview.summary.flaggedCount}
          </p>
        </div>
        <div className="pixel-card p-3">
          <p className="text-xs text-[var(--ink-muted)]">สลิปที่ยกเลิก</p>
          <p className="font-pixel text-xl font-bold mt-1 text-[var(--ink-muted)]">
            {overview.summary.rejectedCount}
          </p>
        </div>
      </section>

      {/* Event Status Switcher & Schedule */}
      {activeEvent ? (
        <section className="pixel-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold">
                1. ควบคุมสถานะการโหวต {isViewingArchived && <span className="px-badge bg-[#FFD166] text-[#1A0B2E] ml-1">คลังประวัติ</span>}
              </h2>
              <p className="text-xs text-[var(--ink-muted)]">{activeEvent.event_title}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isViewingArchived ? (
                <button
                  type="button"
                  onClick={() => {
                    setViewingEventId(null);
                    void fetchOverview(passcode, statusFilter, null);
                  }}
                  className="pixel-btn min-h-[40px] px-3 bg-[#72DDF7] text-[#1A0B2E] text-xs font-bold"
                >
                  ← กลับไปกิจกรรมปัจจุบัน
                </button>
              ) : !confirmArchive ? (
                <button
                  type="button"
                  onClick={() => setConfirmArchive(true)}
                  className="pixel-btn min-h-[40px] px-3 bg-[var(--bg-card-alt)] text-xs font-bold"
                >
                  📦 เก็บกิจกรรมนี้เข้าคลัง
                </button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void runPendingAction('archive-event', handleArchiveEvent)}
                    disabled={pendingActions.has('archive-event')}
                    className="pixel-btn min-h-[40px] px-3 bg-[#FFD166] text-[#1A0B2E] text-xs font-bold"
                  >
                    {pendingActions.has('archive-event') ? 'กำลังเก็บเข้าคลัง...' : 'ยืนยันเก็บเข้าคลัง'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmArchive(false)}
                    className="pixel-btn min-h-[40px] px-2.5 bg-[var(--bg-card)] text-xs font-semibold"
                  >
                    ยกเลิก
                  </button>
                </div>
              )}
            </div>
          </div>

          {!isViewingArchived && (
            <>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { key: 'waiting', label: 'รอเปิดโหวต', bg: 'bg-[#A8E6FF]' },
                    { key: 'open', label: 'เปิดโหวต', bg: 'bg-[#72EFDD]' },
                    { key: 'closed', label: 'ปิดโหวต', bg: 'bg-[#FFB7D5]' },
                  ] as const
                ).map((item) => {
                  const active = currentStatus === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => void runPendingAction(`event-${item.key}`, () => updateEventSettings(item.key))}
                      disabled={pendingActions.has(`event-${item.key}`)}
                      className={`pixel-btn min-h-[44px] text-xs sm:text-sm font-bold ${
                        active ? `${item.bg} text-[#231942]` : 'bg-[var(--bg-card-alt)]'
                      }`}
                    >
                      {pendingActions.has(`event-${item.key}`)
                        ? 'กำลังบันทึก...'
                        : active ? `✓ ${item.label}` : item.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-col sm:flex-row gap-2 pt-1">
                <input
                  type="text"
                  value={eventTitleInput}
                  onChange={(e) => setEventTitleInput(e.target.value)}
                  placeholder="ชื่อกิจกรรม..."
                  className="pixel-input flex-1 min-h-[44px] px-2.5 text-base"
                />
                <button
                  type="button"
                  onClick={() => void runPendingAction('event-title', () => updateEventSettings())}
                  disabled={pendingActions.has('event-title')}
                  className="pixel-btn min-h-[44px] px-4 bg-[#A8E6FF] text-[#231942] text-xs font-bold shrink-0"
                >
                  {pendingActions.has('event-title') ? 'กำลังบันทึก...' : 'บันทึกชื่อกิจกรรม'}
                </button>
              </div>

              {/* Thai QR Merchant / Bill Payment Template Helper */}
              <div className="border-t border-[var(--border)]/20 pt-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div>
                    <h3 className="text-xs font-bold flex items-center gap-1.5">
                      💳 บัญชี PromptPay (Tag 29)
                    </h3>
                    <p className="text-[11px] text-[var(--ink-muted)]">
                      ปัจจุบัน: <strong className="font-mono text-[var(--ink)]">{qrConfig.receiverId}</strong>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      clearQrConfig();
                      setQrConfig(getSavedQrConfig());
                      setQrScanNotice('รีเซ็ตเป็นค่าเริ่มต้นจากระบบแล้ว');
                    }}
                    className="pixel-btn px-2.5 py-1 text-[11px] bg-[var(--bg-card)] font-semibold"
                  >
                    รีเซ็ตค่าเริ่มต้น
                  </button>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={qrRawInput}
                    onChange={(e) => setQrRawInput(e.target.value)}
                    placeholder="วาง QR ไทยเพื่ออ่านรหัสบัญชี หรือกรอกเบอร์ PromptPay..."
                    className="pixel-input flex-1 min-h-[40px] px-2.5 text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const text = qrRawInput.trim();
                      if (!text) return;
                      const extracted = extractMerchantQrTemplate(text);
                      if (extracted) {
                        if (extracted.type !== 'promptpay') {
                          setQrScanNotice('นำเข้าได้เฉพาะ QR PromptPay (Tag 29); กรุณากรอกเบอร์/ID ผู้รับที่ถูกต้อง');
                          return;
                        }
                        const receiverId = normalizePromptPayReceiverId(extracted.billerId);
                        if (!receiverId) {
                          setQrScanNotice('รหัสผู้รับใน QR นี้ไม่ใช่เบอร์/ID PromptPay ที่รองรับ');
                          return;
                        }
                        const newConfig: PromptPayConfig = {
                          receiverId,
                        };
                        saveQrConfig(newConfig);
                        setQrConfig(newConfig);
                        setQrRawInput('');
                        setQrScanNotice(`อ่าน PromptPay Tag 29 แล้ว: ${receiverId}`);
                      } else {
                        // Treat as manual ID
                        const receiverId = normalizePromptPayReceiverId(text);
                        if (!receiverId) {
                          setQrScanNotice('กรุณากรอกเบอร์ PromptPay 10 หลัก, เลขประจำตัว 13 หลัก หรือ e-Wallet ID 15 หลัก');
                          return;
                        }
                        const newConfig: PromptPayConfig = {
                          receiverId,
                        };
                        saveQrConfig(newConfig);
                        setQrConfig(newConfig);
                        setQrRawInput('');
                        setQrScanNotice(`บันทึกรหัสผู้รับ PromptPay: ${receiverId} เรียบร้อยแล้ว`);
                      }
                    }}
                    className="pixel-btn min-h-[40px] px-3 bg-[#72EFDD] text-[#231942] text-xs font-bold shrink-0"
                  >
                    ถอดรหัส / บันทึก
                  </button>
                  <button
                    type="button"
                    onClick={() => qrImageInputRef.current?.click()}
                    className="pixel-btn min-h-[40px] px-3 bg-[#FFB7D5] text-[#231942] text-xs font-bold shrink-0"
                  >
                    📷 อัปโหลดรูป QR เพื่ออ่าน
                  </button>
                  <input
                    ref={qrImageInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      try {
                        const jsQR = (await import('jsqr')).default;
                        const img = new Image();
                        const objectUrl = URL.createObjectURL(file);
                        img.onload = () => {
                          const canvas = document.createElement('canvas');
                          canvas.width = img.width;
                          canvas.height = img.height;
                          const ctx = canvas.getContext('2d');
                          if (!ctx) return;
                          ctx.drawImage(img, 0, 0);
                          const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                          const qrCode = jsQR(imgData.data, imgData.width, imgData.height);
                          URL.revokeObjectURL(objectUrl);
                          if (qrCode?.data) {
                            const extracted = extractMerchantQrTemplate(qrCode.data);
                            if (extracted?.type === 'promptpay') {
                              const receiverId = normalizePromptPayReceiverId(extracted.billerId);
                              if (!receiverId) {
                                setQrScanNotice('รหัสผู้รับใน QR นี้ไม่ใช่เบอร์/ID PromptPay ที่รองรับ');
                                return;
                              }
                              const newConfig: PromptPayConfig = {
                                receiverId,
                              };
                              saveQrConfig(newConfig);
                              setQrConfig(newConfig);
                              setQrScanNotice(`อ่าน PromptPay Tag 29 จากรูปแล้ว: ${receiverId}`);
                            } else if (extracted?.type === 'bill_payment') {
                              setQrScanNotice('QR นี้เป็น Bill Payment (Tag 30); นำเข้าได้เฉพาะ PromptPay receiver (Tag 29)');
                            } else if (extracted) {
                              setQrScanNotice('QR นี้ไม่มีรหัส PromptPay receiver ที่รองรับ');
                            } else {
                              setQrScanNotice(`พบ QR แต่ไม่ใช่ฟอร์แมต Thai QR (ข้อมูล: ${qrCode.data.slice(0, 30)}...)`);
                            }
                          } else {
                            setQrScanNotice('ไม่พบ QR Code ในรูปภาพ กรุณาลองใช้รูปที่ชัดเจน');
                          }
                        };
                        img.src = objectUrl;
                      } catch {
                        setQrScanNotice('เกิดข้อผิดพลาดในการอ่านไฟล์รูป');
                      }
                      e.target.value = '';
                    }}
                  />
                </div>
                {qrScanNotice && (
                  <p className="text-[11px] font-semibold text-[#0369A1] dark:text-[#72DDF7]">
                    ✓ {qrScanNotice}
                  </p>
                )}
              </div>
            </>
          )}
        </section>
      ) : (
        <section className="pixel-card p-4 space-y-2 text-center">
          <p className="font-bold text-sm">ยังไม่มีกิจกรรมที่เปิดใช้งานอยู่</p>
          <p className="text-xs text-[var(--ink-muted)]">สร้างกิจกรรมใหม่ด้านล่างเพื่อเริ่มรอบโหวตใหม่</p>
        </section>
      )}

      {/* Cash / Booth Mode */}
      <section className="pixel-card p-4 space-y-3">
        <h2 className="text-base font-bold">2. เพิ่มคะแนนหน้างาน (เงินสด / บูธ)</h2>
        <form onSubmit={(e) => {
          e.preventDefault();
          void runPendingAction('cash-vote', () => handleAddCashVote(e));
        }} className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
          <select
            value={cashBandId}
            onChange={(e) => setCashBandId(e.target.value)}
            className="pixel-input min-h-[44px] px-2.5 text-base"
          >
            {overview.bands.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            value={cashRoses}
            onChange={(e) => setCashRoses(e.target.value)}
            placeholder="จำนวนดอก"
            className="pixel-input min-h-[44px] px-2.5 text-base"
          />
          <input
            type="text"
            value={cashNote}
            onChange={(e) => setCashNote(e.target.value)}
            placeholder="หมายเหตุ (เช่น บูธหน้างาน)"
            className="pixel-input min-h-[44px] px-2.5 text-base"
          />
          <button
            type="submit"
            disabled={pendingActions.has('cash-vote')}
            className="pixel-btn min-h-[44px] bg-[#72EFDD] text-[#231942] font-bold text-xs sm:text-sm"
          >
            {pendingActions.has('cash-vote') ? 'กำลังเพิ่ม...' : '+ เพิ่มคะแนนหน้างาน'}
          </button>
        </form>
      </section>

      {/* Vote Moderation & Export */}
      <section className="pixel-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold">3. ตรวจสอบสลิป & รายการโหวต</h2>
          <button
            type="button"
            onClick={() => void handleExportCsv()}
            className="pixel-btn min-h-[44px] px-3.5 bg-[#A8E6FF] text-[#231942] text-xs font-bold"
          >
            ส่งออก CSV
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          {(
            [
              { key: 'all', label: 'ทั้งหมด' },
              { key: 'flagged', label: `รอตรวจสอบ (${overview.summary.flaggedCount})` },
              { key: 'verified', label: `ยืนยันแล้ว (${overview.summary.verifiedCount})` },
              { key: 'rejected', label: `ยกเลิก (${overview.summary.rejectedCount})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => {
                if (tab.key === statusFilter) {
                  void fetchOverview(passcode, statusFilter);
                  return;
                }
                setLoading(true);
                setStatusFilter(tab.key);
              }}
              className={`pixel-btn min-h-[44px] px-3 text-xs font-bold ${
                statusFilter === tab.key
                  ? 'bg-[#FF8FAB] text-[#231942]'
                  : 'bg-[var(--bg-card-alt)]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b-2 border-[var(--border)]">
                <th className="py-2 pr-2">เวลา</th>
                <th className="py-2 pr-2">วงดนตรี</th>
                <th className="py-2 pr-2">ดอก (บาท)</th>
                <th className="py-2 pr-2">Ref / ยอด OCR</th>
                <th className="py-2 pr-2">ผลตรวจ / เหตุผล</th>
                <th className="py-2 pr-2">สถานะ</th>
                <th className="py-2 text-right">จัดการ</th>
              </tr>
            </thead>
            <tbody>
              {overview.votes.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-4 text-center text-[var(--ink-muted)]">
                    ยังไม่มีรายการในหมวดนี้
                  </td>
                </tr>
              ) : (
                overview.votes.map((vote) => {
                  const pct = vote.ocr_match_pct;
                  const pctClass =
                    pct === null
                      ? 'bg-[var(--bg-card-alt)] text-[var(--ink-muted)]'
                      : pct >= 70
                        ? 'bg-[#6EE7B7] text-[#1A0B2E]'
                        : pct > 50
                          ? 'bg-[#FFD166] text-[#1A0B2E]'
                          : 'bg-[#FFB3C6] text-[#1A0B2E]';
                  const amountMismatch =
                    vote.ocr_detected_amount !== null &&
                    Math.round(vote.ocr_detected_amount * 100) < Math.round(vote.amount_thb * 100);
                  const diagnosticLines = getReviewDiagnosticLines(vote);

                  return (
                    <tr
                      key={vote.id}
                      className="border-b border-[var(--border)]/25 align-middle"
                    >
                      <td className="py-2 pr-2 whitespace-nowrap">
                        {new Date(vote.created_at).toLocaleTimeString('th-TH', {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </td>
                      <td className="py-2 pr-2 font-semibold">
                        {bandNameById.get(vote.band_id) ?? vote.band_id}
                      </td>
                      <td className="py-2 pr-2 whitespace-nowrap font-bold">
                        {vote.roses} ({vote.amount_thb} ฿)
                      </td>
                      <td className="py-2 pr-2 max-w-[170px]">
                        <p className="truncate font-mono text-[11px]" title={vote.trans_ref}>
                          {vote.trans_ref}
                        </p>
                        {vote.ocr_detected_amount !== null && (
                          <p
                            className={`text-[10px] font-bold ${
                              amountMismatch ? 'text-red-600 dark:text-red-300' : 'text-[var(--ink-muted)]'
                            }`}
                          >
                            ยอดสลิป: {vote.ocr_detected_amount.toLocaleString('th-TH')} ฿
                          </p>
                        )}
                      </td>
                      <td className="py-2 pr-2 align-top">
                        <div className="flex min-w-[220px] max-w-[340px] flex-col items-start gap-1 whitespace-normal">
                          <span className={`px-1.5 py-0.5 border border-[var(--border)] font-bold text-[10px] ${pctClass}`}>
                            {pct !== null ? `ตรง ${pct}%` : '–'}
                          </span>
                          <span className="text-[11px] text-[var(--ink-muted)] font-semibold">
                            {getThaiReasonLabel(vote)}
                          </span>
                          {diagnosticLines.length > 0 && (
                            <details className="w-full text-[10px] leading-snug text-[var(--ink-muted)]">
                              <summary className="cursor-pointer select-none font-semibold underline underline-offset-2">
                                ดูรายละเอียด
                              </summary>
                              <div className="mt-1 space-y-0.5 break-words">
                                {diagnosticLines.map((line, index) => (
                                  <p key={`${vote.id}-diagnostic-${index}`}>{line}</p>
                                ))}
                              </div>
                            </details>
                          )}
                        </div>
                      </td>
                      <td className="py-2 pr-2">
                        <span
                          className={`inline-block px-2 py-0.5 border-2 border-[var(--border)] font-bold whitespace-nowrap ${
                            vote.status === 'verified'
                              ? 'bg-[#72EFDD] text-[#231942]'
                              : vote.status === 'flagged'
                                ? 'bg-[#FFD166] text-[#231942]'
                                : 'bg-gray-200 text-gray-800'
                          }`}
                        >
                          {vote.status === 'verified'
                            ? 'ยืนยันแล้ว'
                            : vote.status === 'flagged'
                              ? 'รอตรวจสอบ'
                              : 'ยกเลิก'}
                        </span>
                      </td>
                      <td className="py-2 text-right whitespace-nowrap space-x-1.5">
                        {processingVoteIds.has(vote.id) ? (
                          <span className="text-xs font-bold text-[var(--ink-muted)]" role="status">
                            กำลังบันทึก...
                          </span>
                        ) : vote.status !== 'verified' && (
                          <button
                            type="button"
                            onClick={() => void handleModerateVote(vote.id, 'approve')}
                            className="pixel-btn min-h-[36px] px-2.5 bg-[#72EFDD] text-[#231942] font-bold"
                          >
                            อนุมัติ
                          </button>
                        )}
                        {!processingVoteIds.has(vote.id) && vote.status !== 'rejected' && (
                          <button
                            type="button"
                            onClick={() => void handleModerateVote(vote.id, 'reject')}
                            className="pixel-btn min-h-[36px] px-2.5 bg-[#FFB7D5] text-[#231942] font-bold"
                          >
                            ยกเลิก
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Band Manager */}
      <section className="pixel-card p-4 space-y-3">
        <h2 className="text-base font-bold">4. จัดการรายชื่อวงดนตรี</h2>

        <form onSubmit={(e) => {
          e.preventDefault();
          void runPendingAction('create-band', () => handleCreateBand(e));
        }} className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
          <input
            type="text"
            value={newBandName}
            onChange={(e) => setNewBandName(e.target.value)}
            placeholder="ชื่อวงใหม่ *"
            className="pixel-input min-h-[44px] px-2.5 text-base sm:col-span-2"
            required
          />
          <input
            type="text"
            value={newBandTagline}
            onChange={(e) => setNewBandTagline(e.target.value)}
            placeholder="แนวเพลง / คำโปรย"
            className="pixel-input min-h-[44px] px-2.5 text-base"
          />
          <select
            value={newBandImage}
            onChange={(e) => setNewBandImage(e.target.value)}
            className="pixel-input min-h-[44px] px-2.5 text-base"
          >
            {BAND_ICON_PRESETS.map((src, idx) => (
              <option key={src} value={src}>
                ไอคอนวง #{idx + 1}
              </option>
            ))}
          </select>
          <div className="flex gap-2">
            <input
              type="number"
              value={newBandSort}
              onChange={(e) => setNewBandSort(e.target.value)}
              placeholder="ลำดับ"
              className="pixel-input w-20 min-h-[44px] px-2 text-base"
            />
            <button
              type="submit"
              disabled={pendingActions.has('create-band')}
              className="pixel-btn flex-1 min-h-[44px] bg-[#FF8FAB] text-[#231942] font-bold text-xs"
            >
              {pendingActions.has('create-band') ? 'กำลังเพิ่ม...' : '+ เพิ่มวงใหม่'}
            </button>
          </div>
        </form>

        <div className="grid gap-2.5">
          {overview.bands.map((band) => {
            const isEditing = editingBand?.id === band.id;
            return (
              <div key={band.id} className="pixel-card-alt p-3 space-y-2">
                {isEditing ? (
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                    <input
                      type="text"
                      value={editingBand.name}
                      onChange={(e) =>
                        setEditingBand({ ...editingBand, name: e.target.value })
                      }
                      className="pixel-input min-h-[44px] px-2.5 text-base"
                    />
                    <input
                      type="text"
                      value={editingBand.tagline ?? ''}
                      onChange={(e) =>
                        setEditingBand({ ...editingBand, tagline: e.target.value })
                      }
                      className="pixel-input min-h-[44px] px-2.5 text-base"
                    />
                    <input
                      type="number"
                      value={editingBand.sort_order}
                      onChange={(e) =>
                        setEditingBand({
                          ...editingBand,
                          sort_order: Number(e.target.value) || 0,
                        })
                      }
                      className="pixel-input min-h-[44px] px-2.5 text-base"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => void runPendingAction(`update-band-${editingBand.id}`, () => handleUpdateBand(editingBand))}
                        disabled={pendingActions.has(`update-band-${editingBand.id}`)}
                        className="pixel-btn flex-1 min-h-[44px] bg-[#72EFDD] text-[#231942] font-bold text-xs"
                      >
                        {pendingActions.has(`update-band-${editingBand.id}`) ? 'กำลังบันทึก...' : 'บันทึก'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingBand(null)}
                        className="pixel-btn min-h-[44px] px-3 bg-[var(--bg-card)] text-xs font-semibold"
                      >
                        ยกเลิก
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        src={band.image_url || '/bands/band-1.svg'}
                        alt={band.name}
                        className="w-10 h-10 rounded border-2 border-[var(--border-color)] bg-white shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="font-bold text-sm truncate">
                          {band.name}{' '}
                          {!band.is_active && (
                            <span className="text-xs text-[var(--ink-muted)]">(ซ่อนอยู่)</span>
                          )}
                        </p>
                        <p className="text-xs text-[var(--ink-muted)] truncate">
                          ลำดับ {band.sort_order} • {band.total_roses.toLocaleString('th-TH')} ดอก •{' '}
                          {band.tagline || 'ไม่มีคำโปรย'}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingBand(band)}
                        className="pixel-btn min-h-[40px] px-3 bg-[var(--bg-card)] text-xs font-bold"
                      >
                        แก้ไขข้อมูลวง
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void runPendingAction(`toggle-band-${band.id}`, () => handleUpdateBand({
                            id: band.id,
                            is_active: !band.is_active,
                          }))
                        }
                        disabled={pendingActions.has(`toggle-band-${band.id}`)}
                        className={`pixel-btn min-h-[40px] px-3 text-xs font-bold ${
                          band.is_active
                            ? 'bg-[#FFB7D5] text-[#231942]'
                            : 'bg-[#72EFDD] text-[#231942]'
                        }`}
                      >
                        {pendingActions.has(`toggle-band-${band.id}`)
                          ? 'กำลังบันทึก...'
                          : band.is_active ? 'ซ่อนวงนี้' : 'เปิดใช้งาน'}
                      </button>
                      {confirmDeleteBandId === band.id ? (
                        <>
                          <button
                            type="button"
                            onClick={() => void runPendingAction(`delete-band-${band.id}`, () => handleDeleteBand(band.id))}
                            disabled={pendingActions.has(`delete-band-${band.id}`)}
                            className="pixel-btn min-h-[40px] px-3 bg-red-500 text-white text-xs font-bold"
                          >
                            {pendingActions.has(`delete-band-${band.id}`) ? 'กำลังลบ...' : 'ยืนยันลบวง?'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteBandId(null)}
                            className="pixel-btn min-h-[40px] px-2.5 bg-[var(--bg-card)] text-xs font-semibold"
                          >
                            ยกเลิก
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteBandId(band.id)}
                          className="pixel-btn min-h-[40px] px-3 bg-red-100 text-red-800 text-xs font-bold"
                        >
                          ลบวง
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Multi-Event Management & Archive History */}
      <section className="pixel-card p-4 space-y-4">
        <h2 className="text-base font-bold">5. จัดการกิจกรรม / ประวัติงานที่ผ่านมา</h2>

        <form onSubmit={(e) => {
          e.preventDefault();
          void runPendingAction('create-event', () => handleCreateEvent(e));
        }} className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            value={newEventTitle}
            onChange={(e) => setNewEventTitle(e.target.value)}
            placeholder="ชื่อกิจกรรมใหม่ (เช่น โหวตวงดนตรีขวัญใจมหาชน 2027)..."
            className="pixel-input flex-1 min-h-[44px] px-3 text-base"
            required
          />
          <button
            type="submit"
            disabled={pendingActions.has('create-event')}
            className="pixel-btn min-h-[44px] px-4 bg-[#72DDF7] text-[#1A0B2E] font-bold text-xs sm:text-sm shrink-0"
          >
            {pendingActions.has('create-event') ? 'กำลังสร้างกิจกรรม...' : '+ สร้างกิจกรรมใหม่ (เก็บงานเดิมเข้าคลัง)'}
          </button>
        </form>

        {overview.archivedEvents.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-bold text-[var(--ink-muted)]">
              กิจกรรมที่เก็บเข้าคลัง ({overview.archivedEvents.length} งาน)
            </p>
            <div className="grid gap-2">
              {overview.archivedEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="pixel-card-alt p-3 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="font-bold text-sm truncate">{ev.event_title}</p>
                    <p className="text-xs text-[var(--ink-muted)]">
                      {ev.bandCount} วง • {ev.verifiedRoses.toLocaleString('th-TH')} ดอก (
                      {ev.verifiedThb.toLocaleString('th-TH')} ฿)
                      {ev.archived_at &&
                        ` • เก็บเมื่อ ${new Date(ev.archived_at).toLocaleDateString('th-TH')}`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setViewingEventId(ev.id);
                      void fetchOverview(passcode, statusFilter, ev.id);
                    }}
                    className="pixel-btn min-h-[38px] px-3 bg-[var(--bg-card)] text-xs font-bold"
                  >
                    ดูข้อมูลงานนี้
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

export default AdminPage;
