import generatePayload from 'promptpay-qr';
import QRCode from 'qrcode';

export const ROSE_PRICE_THB = 5;

export interface BillPaymentConfig {
  billerId: string;
  ref1?: string;
  ref2?: string;
  terminalId?: string;
}

export interface PromptPayConfig {
  receiverId: string;
  /**
   * If a full original EMVCo QR code string (000201...) was pasted or uploaded from a merchant image,
   * we store the raw template. Dynamic amount QRs will reuse this exact merchant template
   * preserving all merchant sub-tags (Tag 29 or Tag 30, Tag 58, Tag 59, Tag 60, Tag 62, etc.).
   */
  rawTemplate?: string;
  billPayment?: BillPaymentConfig;
}

const QR_CONFIG_KEY = 'custom_qr_config';

/**
 * Calculates CRC16-CCITT (polynomial 0x1021, initial value 0xFFFF).
 * Standard EMVCo / BOT QR Code checksum algorithm.
 */
export function crc16Ccitt(data: string): string {
  let crc = 0xffff;
  for (let i = 0; i < data.length; i++) {
    crc ^= data.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/**
 * Helper to build an EMVCo TLV element (Tag + 2-digit length + value).
 */
export function formatTlv(tag: string, value: string): string {
  const lenStr = String(value.length).padStart(2, '0');
  return `${tag}${lenStr}${value}`;
}

export interface TlvEntry {
  tag: string;
  length: number;
  value: string;
}

/**
 * Parses an EMVCo TLV string into an ordered array of entries.
 */
export function parseEmvcoTlvEntries(payload: string): TlvEntry[] {
  const entries: TlvEntry[] = [];
  let cursor = 0;
  while (cursor + 4 <= payload.length) {
    const tag = payload.slice(cursor, cursor + 2);
    const len = Number.parseInt(payload.slice(cursor + 2, cursor + 4), 10);
    if (Number.isNaN(len)) break;
    const start = cursor + 4;
    const end = start + len;
    if (end > payload.length) break;
    entries.push({ tag, length: len, value: payload.slice(start, end) });
    cursor = end;
  }
  return entries;
}

/**
 * Parses an EMVCo TLV string into a key-value Map (Tag -> Value).
 */
export function parseEmvcoTlv(payload: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const entry of parseEmvcoTlvEntries(payload)) {
    map.set(entry.tag, entry.value);
  }
  return map;
}

/**
 * Checks whether a string is a valid EMVCo Thai QR payload.
 * Must start with `000201` and contain Thai QR AID (`A000000677`, covers both 010111 PromptPay & 010112 Bill Payment).
 */
export function isThaiQrPayload(payload: string): boolean {
  const trimmed = payload.trim();
  return trimmed.startsWith('000201') && trimmed.includes('A000000677');
}

/**
 * Injects or updates Tag 54 (amount), sets Tag 01 to '12' (dynamic) or '11' (static),
 * and recalculates Tag 63 CRC16 checksum on an existing EMVCo Thai QR payload.
 * All other merchant tags (Tag 29/30, Tag 58, 59, 60, 62, etc.) are preserved verbatim.
 */
export function applyAmountToTemplate(rawTemplate: string, amountThb?: number): string {
  const trimmed = rawTemplate.trim();
  const entries = parseEmvcoTlvEntries(trimmed);
  if (entries.length === 0) {
    return trimmed;
  }

  const hasAmount = typeof amountThb === 'number' && Number.isFinite(amountThb) && amountThb > 0;
  const formattedAmount = hasAmount ? amountThb!.toFixed(2) : undefined;
  const pointOfInitiation = hasAmount ? '12' : '11';

  let hasSetTag01 = false;
  let hasSetTag54 = false;

  const resultEntries: { tag: string; value: string }[] = [];

  for (const entry of entries) {
    // Skip old CRC16 Tag 63, we will append a freshly calculated one at the end
    if (entry.tag === '63') continue;

    if (entry.tag === '01') {
      resultEntries.push({ tag: '01', value: pointOfInitiation });
      hasSetTag01 = true;
    } else if (entry.tag === '54') {
      if (formattedAmount) {
        resultEntries.push({ tag: '54', value: formattedAmount });
        hasSetTag54 = true;
      }
      // If no amount, omit Tag 54
    } else {
      resultEntries.push({ tag: entry.tag, value: entry.value });
    }
  }

  // If Tag 01 wasn't in template (rare), insert after Tag 00
  if (!hasSetTag01) {
    const idx00 = resultEntries.findIndex((e) => e.tag === '00');
    resultEntries.splice(idx00 + 1, 0, { tag: '01', value: pointOfInitiation });
  }

  // If Tag 54 needs to be inserted, insert it before Tag 58 (Country Code) or Tag 53
  if (formattedAmount && !hasSetTag54) {
    const idx58 = resultEntries.findIndex((e) => e.tag === '58');
    if (idx58 !== -1) {
      resultEntries.splice(idx58, 0, { tag: '54', value: formattedAmount });
    } else {
      resultEntries.push({ tag: '54', value: formattedAmount });
    }
  }

  // Build string without checksum
  let assembled = '';
  for (const item of resultEntries) {
    assembled += formatTlv(item.tag, item.value);
  }

  const checksumPrefix = assembled + '6304';
  const checksum = crc16Ccitt(checksumPrefix);
  return checksumPrefix + checksum;
}

export interface ExtractedQrInfo {
  billerId: string;
  ref1?: string;
  ref2?: string;
  terminalId?: string;
  merchantName?: string;
  rawPayload: string;
  type: 'bill_payment' | 'promptpay' | 'emvco_other';
}

/**
 * Decodes an official EMVCo Thai QR Code card string (000201...).
 * Accepts BOTH:
 * - Tag 30 (Bill Payment / Merchant, AID A000000677010112)
 * - Tag 29 (Personal PromptPay, AID A000000677010111)
 * Extracts billerId, ref1, ref2, terminalId, merchantName, and preserves rawPayload.
 */
export function extractMerchantQrTemplate(rawQr: string): ExtractedQrInfo | null {
  const trimmed = rawQr.trim();
  if (!isThaiQrPayload(trimmed)) {
    return null;
  }

  const tags = parseEmvcoTlv(trimmed);
  const merchantName = tags.get('59');

  // Check Tag 30 (Bill Payment)
  const tag30 = tags.get('30');
  if (tag30) {
    const sub30 = parseEmvcoTlv(tag30);
    const billerId = sub30.get('01');
    const ref1 = sub30.get('02');
    const ref2 = sub30.get('03');

    let terminalId: string | undefined;
    const tag62 = tags.get('62');
    if (tag62) {
      const sub62 = parseEmvcoTlv(tag62);
      terminalId = sub62.get('07'); // Terminal ID
    }

    if (billerId) {
      return {
        billerId,
        ref1: ref1 || undefined,
        ref2: ref2 || undefined,
        terminalId: terminalId || undefined,
        merchantName: merchantName || undefined,
        rawPayload: trimmed,
        type: 'bill_payment',
      };
    }
  }

  // Check Tag 29 (Standard PromptPay)
  const tag29 = tags.get('29');
  if (tag29) {
    const sub29 = parseEmvcoTlv(tag29);
    // Sub-tag 01 is mobile (formatted with 0066), 02 is National ID/Tax ID, 03 is e-Wallet
    let mobileOrNationalId = sub29.get('01') || sub29.get('02') || sub29.get('03');
    if (mobileOrNationalId) {
      // If mobile formatted as 00668XXXXXXXX, convert back to 08XXXXXXXX for readable display
      if (mobileOrNationalId.startsWith('0066')) {
        mobileOrNationalId = '0' + mobileOrNationalId.slice(4);
      }
      return {
        billerId: mobileOrNationalId,
        merchantName: merchantName || undefined,
        rawPayload: trimmed,
        type: 'promptpay',
      };
    }
  }

  // Fallback for any other valid EMVCo Thai QR (starts with 000201 + A000000677)
  return {
    billerId: 'THAI_QR',
    merchantName: merchantName || undefined,
    rawPayload: trimmed,
    type: 'emvco_other',
  };
}

/**
 * Builds Thai QR Bill Payment (Tag 30) EMVCo payload from scratch.
 * AID: A000000677010112 (Bank of Thailand Thai QR Bill Payment)
 */
export function buildBillPaymentPayload(
  billerId: string,
  amountThb?: number,
  options?: { ref1?: string; ref2?: string; terminalId?: string },
): string {
  const sanitizedBillerId = billerId.replace(/\D/g, '');
  const ref1 = options?.ref1 ? options.ref1.trim() : sanitizedBillerId;
  const ref2 = options?.ref2 ? options.ref2.trim() : undefined;
  const terminalId = options?.terminalId ? options.terminalId.trim() : undefined;

  let tag30Content = formatTlv('00', 'A000000677010112') + formatTlv('01', sanitizedBillerId);
  if (ref1) {
    tag30Content += formatTlv('02', ref1);
  }
  if (ref2) {
    tag30Content += formatTlv('03', ref2);
  }

  const hasAmount = typeof amountThb === 'number' && Number.isFinite(amountThb) && amountThb > 0;
  const pointOfInitiation = hasAmount ? '12' : '11';

  let payload =
    formatTlv('00', '01') +
    formatTlv('01', pointOfInitiation) +
    formatTlv('30', tag30Content) +
    formatTlv('53', '764');

  if (hasAmount) {
    payload += formatTlv('54', amountThb.toFixed(2));
  }

  payload += formatTlv('58', 'TH');

  if (terminalId) {
    const tag62Content = formatTlv('07', terminalId);
    payload += formatTlv('62', tag62Content);
  }

  const checksumPrefix = payload + '6304';
  const checksum = crc16Ccitt(checksumPrefix);
  return checksumPrefix + checksum;
}

export function isBillPaymentId(id: string): boolean {
  const digits = id.replace(/\D/g, '');
  return digits.length === 15 && digits.startsWith('004');
}

/**
 * Returns the currently active PromptPay / Bill Payment configuration.
 * Checked in order: localStorage override -> env variable -> default.
 */
export function getSavedQrConfig(): PromptPayConfig {
  try {
    const raw = localStorage.getItem(QR_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PromptPayConfig;
      if (parsed?.receiverId || parsed?.rawTemplate) return parsed;
    }
  } catch {
    // Ignore localStorage errors
  }

  const envId = (import.meta.env.VITE_PROMPTPAY_ID as string | undefined)?.trim();
  const receiverId = envId || '004999198953464';

  if (isBillPaymentId(receiverId)) {
    return {
      receiverId,
      billPayment: {
        billerId: receiverId,
        ref1: '004999198953464',
      },
    };
  }

  return { receiverId };
}

export function saveQrConfig(config: PromptPayConfig) {
  try {
    localStorage.setItem(QR_CONFIG_KEY, JSON.stringify(config));
  } catch {
    // Ignore localStorage errors
  }
}

export function clearQrConfig() {
  try {
    localStorage.removeItem(QR_CONFIG_KEY);
  } catch {
    // Ignore
  }
}

export function getConfiguredPromptPayId(): string {
  return getSavedQrConfig().receiverId;
}

/**
 * Builds the appropriate EMVCo QR code string:
 * 1. If an exact rawTemplate exists from an uploaded/pasted official QR, injects the amount and recalculates CRC16.
 * 2. Else if 15-digit Biller ID (Tag 30 Bill Payment), generates Tag 30 payload.
 * 3. Otherwise (mobile 10 digits or national ID 13 digits), uses Tag 29 via promptpay-qr.
 */
export function buildPromptPayPayload(
  targetId: string,
  amountThb: number,
  options?: { ref1?: string; ref2?: string; terminalId?: string },
): string {
  const config = getSavedQrConfig();

  // 1. If an exact merchant template was captured from the official bank QR image, reuse it!
  if (config.rawTemplate && isThaiQrPayload(config.rawTemplate)) {
    return applyAmountToTemplate(config.rawTemplate, amountThb);
  }

  const receiverId = targetId || config.receiverId;

  // 2. If 15-digit Biller ID
  if (isBillPaymentId(receiverId)) {
    return buildBillPaymentPayload(receiverId, amountThb, {
      ref1: options?.ref1 ?? config.billPayment?.ref1,
      ref2: options?.ref2 ?? config.billPayment?.ref2,
      terminalId: options?.terminalId ?? config.billPayment?.terminalId,
    });
  }

  // 3. Personal PromptPay (Tag 29)
  return generatePayload(receiverId, { amount: amountThb });
}

export async function renderPromptPayQrToCanvas(
  canvas: HTMLCanvasElement,
  promptpayId: string,
  amountThb: number,
  options?: { ref1?: string; ref2?: string; terminalId?: string },
): Promise<string> {
  const payload = buildPromptPayPayload(promptpayId, amountThb, options);
  await QRCode.toCanvas(canvas, payload, {
    width: 220,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#231942',
      light: '#FFFFFF',
    },
  });
  return payload;
}

export async function renderUrlQrToCanvas(
  canvas: HTMLCanvasElement,
  url: string,
  size = 180,
): Promise<void> {
  await QRCode.toCanvas(canvas, url, {
    width: size,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#231942',
      light: '#FFFFFF',
    },
  });
}

export function downloadCanvasAsPng(canvas: HTMLCanvasElement, filename: string) {
  const exportCanvas = document.createElement('canvas');
  exportCanvas.width = 512;
  exportCanvas.height = 512;
  const context = exportCanvas.getContext('2d');
  if (!context) {
    throw new Error('Unable to create QR export canvas');
  }
  context.fillStyle = '#FFFFFF';
  context.fillRect(0, 0, exportCanvas.width, exportCanvas.height);
  context.imageSmoothingEnabled = false;
  context.drawImage(canvas, 0, 0, exportCanvas.width, exportCanvas.height);

  const url = exportCanvas.toDataURL('image/png');
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
