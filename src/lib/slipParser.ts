import type { OcrReason } from '../types';
import {
  AUTO_APPROVE_MATCH_PCT,
  matchesExpectedRecipientName,
  extractSlipTimestamp,
  parseSlipOcrFields,
  REVIEWABLE_MATCH_PCT,
} from './ocrMatcher.ts';

export interface OcrSlipResult {
  ocrMatchPct: number;
  ocrDetectedAmount: number | null;
  ocrReason: OcrReason;
  ocrFailed: boolean;
  ocrRecipientMismatch: boolean;
  ocrReceiverName: string | null;
  ocrReceiverNameMatched: boolean;
  ocrReference: string | null;
  ocrTimestamp: string | null;
  ocrProvider: string | null;
  ocrRawText: string;
}

export function isRecipientMatchReviewable(
  result: Pick<OcrSlipResult, 'ocrMatchPct' | 'ocrFailed'> | null,
): boolean {
  return result !== null && !result.ocrFailed && result.ocrMatchPct >= REVIEWABLE_MATCH_PCT;
}

export function isRecipientMatchAutoApprovable(
  result: Pick<OcrSlipResult, 'ocrMatchPct' | 'ocrFailed' | 'ocrReceiverName'> | null,
): boolean {
  return result !== null &&
    !result.ocrFailed &&
    result.ocrMatchPct >= AUTO_APPROVE_MATCH_PCT &&
    matchesExpectedRecipientName(result.ocrReceiverName);
}

export interface DecodedSlipResult {
  qrDecoded: boolean;
  transRef: string;
  rawPayload: string;
  bankCode: string | null;
  decodedAmount: number | null;
  isPromptPayPaymentQr: boolean;
  timestamp?: string | null;
  reason?: string;
}

interface TlvTag {
  tag: string;
  value: string;
}

const QR_SCAN_TIMEOUT_MS = 10_000;

export function parseTlv(input: string): TlvTag[] | null {
  if (!input || input.length < 4) return null;
  const tags: TlvTag[] = [];
  let cursor = 0;

  while (cursor < input.length) {
    if (cursor + 4 > input.length) return null;
    const tag = input.slice(cursor, cursor + 2);
    const lenStr = input.slice(cursor + 2, cursor + 4);
    if (!/^\d{2}$/.test(tag) || !/^\d{2}$/.test(lenStr)) return null;
    const len = Number.parseInt(lenStr, 10);
    const start = cursor + 4;
    const end = start + len;
    if (end > input.length) return null;

    tags.push({ tag, value: input.slice(start, end) });
    cursor = end;
  }

  return tags.length > 0 ? tags : null;
}

export function parseThaiSlipQrString(rawPayload: string): DecodedSlipResult {
  const payload = rawPayload.trim();
  if (!payload) {
    return {
      qrDecoded: false,
      transRef: '',
      rawPayload: '',
      bankCode: null,
      decodedAmount: null,
      isPromptPayPaymentQr: false,
      reason: 'empty_payload',
    };
  }

  const topTags = parseTlv(payload);
  if (!topTags) {
    return {
      qrDecoded: false,
      transRef: '',
      rawPayload: payload,
      bankCode: null,
      decodedAmount: null,
      isPromptPayPaymentQr: false,
      reason: 'not_tlv',
    };
  }

  const tagMap = new Map(topTags.map((t) => [t.tag, t.value]));
  const tag00 = tagMap.get('00') ?? '';

  if (tag00 === '01' && (tagMap.has('29') || tagMap.has('30'))) {
    return {
      qrDecoded: false,
      transRef: '',
      rawPayload: payload,
      bankCode: null,
      decodedAmount: tagMap.has('54') ? Number.parseFloat(tagMap.get('54')!) || null : null,
      isPromptPayPaymentQr: true,
      reason: 'promptpay_payment_qr',
    };
  }

  const nestedTags = parseTlv(tag00);
  if (nestedTags) {
    const nestedMap = new Map(nestedTags.map((t) => [t.tag, t.value]));
    const slipVersion = nestedMap.get('00') ?? '';
    const transRef = nestedMap.get('02')?.trim() ?? '';
    const bankCode = nestedMap.get('01')?.trim() ?? null;
    const rawAmount = tagMap.get('54');
    const parsedAmount = rawAmount ? Number.parseFloat(rawAmount) : NaN;
    const decodedAmount =
      Number.isFinite(parsedAmount) && parsedAmount > 0 ? parsedAmount : null;

    if (slipVersion === '000001' && /^\d{3}$/.test(bankCode ?? '') && transRef.length >= 6) {
      return {
        qrDecoded: true,
        transRef,
        rawPayload: payload,
        bankCode,
        decodedAmount,
        isPromptPayPaymentQr: false,
        timestamp: extractSlipTimestamp(payload),
        reason: 'transfer_slip_qr',
      };
    }
  }

  return {
    qrDecoded: false,
    transRef: '',
    rawPayload: payload,
    bankCode: null,
    decodedAmount: null,
    isPromptPayPaymentQr: false,
    reason: 'missing_trans_ref',
  };
}

function loadImageFromFile(file: File, timeoutMs?: number): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    const timeout =
      timeoutMs === undefined
        ? undefined
        : window.setTimeout(() => {
            URL.revokeObjectURL(objectUrl);
            reject(new Error('QR_SCAN_TIMEOUT'));
          }, timeoutMs);
    img.onload = () => {
      if (timeout !== undefined) window.clearTimeout(timeout);
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      if (timeout !== undefined) window.clearTimeout(timeout);
      URL.revokeObjectURL(objectUrl);
      reject(new Error('ไม่สามารถอ่านไฟล์รูปภาพได้'));
    };
    img.src = objectUrl;
  });
}

/**
 * Lazy-loads jsQR and decodes a bank transfer slip image on a downscaled canvas
 * so mobile browsers decode quickly without UI lag.
 */
export async function decodeSlipImageFile(file: File): Promise<DecodedSlipResult> {
  const deadline = Date.now() + QR_SCAN_TIMEOUT_MS;
  let timeoutId: number | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timeoutId = window.setTimeout(() => reject(new Error('QR_SCAN_TIMEOUT')), QR_SCAN_TIMEOUT_MS);
  });
  let jsQR: (typeof import('jsqr'))['default'];
  let img: HTMLImageElement;
  try {
    const [qrModule, loadedImage] = await Promise.race([
      Promise.all([import('jsqr'), loadImageFromFile(file, QR_SCAN_TIMEOUT_MS)]),
      timedOut,
    ]);
    jsQR = qrModule.default;
    img = loadedImage;
  } finally {
    if (timeoutId !== undefined) window.clearTimeout(timeoutId);
  }

  const checkDeadline = () => {
    if (Date.now() >= deadline) throw new Error('QR_SCAN_TIMEOUT');
  };
  checkDeadline();

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return {
      qrDecoded: false,
      transRef: '',
      rawPayload: '',
      bankCode: null,
      decodedAmount: null,
      isPromptPayPaymentQr: false,
    };
  }

  const tryDecodeRegion = (
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    maxDim: number,
    rotation = 0,
  ): string | null => {
    checkDeadline();
    const scale = Math.min(1, maxDim / Math.max(sw, sh));
    const sourceWidth = Math.max(1, Math.round(sw * scale));
    const sourceHeight = Math.max(1, Math.round(sh * scale));
    const rotated = rotation === 90 || rotation === 270;
    const w = rotated ? sourceHeight : sourceWidth;
    const h = rotated ? sourceWidth : sourceHeight;
    canvas.width = w;
    canvas.height = h;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.drawImage(
      img,
      sx,
      sy,
      sw,
      sh,
      -sourceWidth / 2,
      -sourceHeight / 2,
      sourceWidth,
      sourceHeight,
    );
    ctx.restore();
    const imageData = ctx.getImageData(0, 0, w, h);
    const code = jsQR(imageData.data, w, h, { inversionAttempts: 'attemptBoth' });
    checkDeadline();
    return code?.data ?? null;
  };

  // Start with a higher-resolution pass; phone screenshots often have a small Mini-QR.
  let rawData = tryDecodeRegion(0, 0, img.naturalWidth, img.naturalHeight, 1600);

  // Some mobile image pipelines preserve a sideways EXIF orientation in the decoded bitmap.
  if (!rawData) {
    for (const rotation of [90, 180, 270]) {
      rawData = tryDecodeRegion(0, 0, img.naturalWidth, img.naturalHeight, 1600, rotation);
      if (rawData) break;
    }
  }

  // Pass 2: Bottom half higher-res crop (Thai bank slips place Mini-QR at bottom)
  if (!rawData && img.naturalHeight > 400) {
    const halfY = Math.floor(img.naturalHeight * 0.45);
    rawData = tryDecodeRegion(
      0,
      halfY,
      img.naturalWidth,
      img.naturalHeight - halfY,
      1400,
    );
  }

  if (!rawData) {
    return {
      qrDecoded: false,
      transRef: '',
      rawPayload: '',
      bankCode: null,
      decodedAmount: null,
      isPromptPayPaymentQr: false,
      reason: 'qr_not_found',
    };
  }

  return parseThaiSlipQrString(rawData);
}

/**
 * Runs tesseract.js OCR (tha+eng) on a downscaled slip image canvas,
 * scores the OCR text against the recipient keyword set, and parses the transfer amount.
 * Never throws — returns an ocr_failed sentinel on any error or empty text.
 */
export async function runOcrOnSlip(
  file: File,
  expectedAmountThb: number,
): Promise<OcrSlipResult> {
  try {
    const [{ createWorker }, img] = await Promise.all([
      import('tesseract.js'),
      loadImageFromFile(file),
    ]);

    // Downscale large mobile photos to max 1600px so OCR stays fast and memory-safe
    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    }

    const worker = await createWorker('tha+eng');
    let text: string;
    try {
      const { data } = await worker.recognize(ctx ? canvas : file);
      text = data.text ?? '';
    } finally {
      await worker.terminate();
    }

    if (text.trim().length < 5) {
      return {
        ocrMatchPct: 0,
        ocrDetectedAmount: null,
        ocrReason: 'ocr_failed',
        ocrFailed: true,
        ocrRecipientMismatch: false,
        ocrReceiverName: null,
        ocrReceiverNameMatched: false,
        ocrReference: null,
        ocrTimestamp: null,
        ocrProvider: null,
        ocrRawText: text.slice(0, 2000),
      };
    }

    const fields = parseSlipOcrFields(text);
    const {
      matchPct: ocrMatchPct,
      amount: ocrDetectedAmount,
      recipientMismatch: ocrRecipientMismatch,
      receiverName: ocrReceiverName,
      receiverNameMatched: ocrReceiverNameMatched,
    } = fields;

    let ocrReason: OcrReason;
    if (ocrRecipientMismatch) {
      ocrReason = 'no_match';
    } else if (ocrMatchPct >= REVIEWABLE_MATCH_PCT && ocrMatchPct < AUTO_APPROVE_MATCH_PCT) {
      ocrReason = 'partial_match';
    } else if (ocrMatchPct >= AUTO_APPROVE_MATCH_PCT) {
      if (ocrDetectedAmount === null) {
        ocrReason = 'amount_null';
      } else if (Math.round(ocrDetectedAmount * 100) < Math.round(expectedAmountThb * 100)) {
        ocrReason = 'amount_low';
      } else {
        ocrReason = 'ocr_verified';
      }
    } else {
      ocrReason = 'partial_match';
    }

    return {
      ocrMatchPct,
      ocrDetectedAmount,
      ocrReason,
      ocrFailed: false,
      ocrRecipientMismatch,
      ocrReceiverName,
      ocrReceiverNameMatched,
      ocrReference: fields.reference,
      ocrTimestamp: fields.timestamp,
      ocrProvider: fields.provider,
      ocrRawText: text.slice(0, 2000),
    };
  } catch {
    return {
      ocrMatchPct: 0,
      ocrDetectedAmount: null,
      ocrReason: 'ocr_failed',
      ocrFailed: true,
      ocrRecipientMismatch: false,
      ocrReceiverName: null,
      ocrReceiverNameMatched: false,
      ocrReference: null,
      ocrTimestamp: null,
      ocrProvider: null,
      ocrRawText: '',
    };
  }
}
