export interface ParsedSlipPayload {
  isValidSlipQr: boolean;
  isPromptPayPaymentQr: boolean;
  transRef: string | null;
  bankCode: string | null;
  provider?: string | null;
  decodedAmount: number | null;
  reason?: string;
}

interface TlvTag {
  tag: string;
  value: string;
}

const BANK_PROVIDERS: Record<string, string> = {
  '002': 'Bangkok Bank',
  '004': 'KBank',
  '006': 'Krungthai',
  '011': 'ttb',
  '014': 'SCB',
  '017': 'Citi',
  '022': 'CIMB',
  '024': 'UOB',
  '025': 'Krungsri',
  '030': 'GSB',
  '033': 'GHB',
  '034': 'BAAC',
  '069': 'KKP',
  '073': 'LH Bank',
};

/**
 * Parse EMVCo / BOT TLV string (2-char tag + 2-char decimal length + value).
 * Returns null if the string is not strictly valid TLV.
 */
export function parseTlv(input: string): TlvTag[] | null {
  if (!input || input.length < 4) return null;
  const tags: TlvTag[] = [];
  let cursor = 0;

  while (cursor < input.length) {
    if (cursor + 4 > input.length) return null;
    const tag = input.slice(cursor, cursor + 2);
    const lenStr = input.slice(cursor + 2, cursor + 4);
    if (!/^\d{2}$/.test(tag) || !/^\d{2}$/.test(lenStr)) {
      return null;
    }
    const len = Number.parseInt(lenStr, 10);
    const valueStart = cursor + 4;
    const valueEnd = valueStart + len;
    if (valueEnd > input.length) return null;

    tags.push({ tag, value: input.slice(valueStart, valueEnd) });
    cursor = valueEnd;
  }

  return tags.length > 0 ? tags : null;
}

/**
 * Parses a Thai bank slip Mini-QR payload (ITMX / BOT standard) and detects
 * PromptPay payment QRs (000201...) or amount mismatches.
 */
export function parseThaiSlipPayload(rawPayload: string | null | undefined): ParsedSlipPayload {
  const payload = typeof rawPayload === 'string' ? rawPayload.trim() : '';
  if (!payload) {
    return {
      isValidSlipQr: false,
      isPromptPayPaymentQr: false,
      transRef: null,
      bankCode: null,
      decodedAmount: null,
      reason: 'empty_payload',
    };
  }

  const topTags = parseTlv(payload);
  if (!topTags) {
    return {
      isValidSlipQr: false,
      isPromptPayPaymentQr: false,
      transRef: null,
      bankCode: null,
      decodedAmount: null,
      reason: 'not_tlv',
    };
  }

  const tagMap = new Map(topTags.map((item) => [item.tag, item.value]));
  const tag00 = tagMap.get('00') ?? '';

  // PromptPay payment QR starts with 000201 (tag 00 = '01') and has tag 29 or 30
  if (tag00 === '01' && (tagMap.has('29') || tagMap.has('30'))) {
    return {
      isValidSlipQr: false,
      isPromptPayPaymentQr: true,
      transRef: null,
      bankCode: null,
      decodedAmount: tagMap.has('54') ? Number.parseFloat(tagMap.get('54')!) || null : null,
      reason: 'promptpay_payment_qr',
    };
  }

  // Standard Thai bank slip Mini-QR: Tag 00 contains nested TLV with 00=version, 01=bankCode, 02=transRef
  const nestedTags = parseTlv(tag00);
  if (nestedTags) {
    const nestedMap = new Map(nestedTags.map((item) => [item.tag, item.value]));
    const slipVersion = nestedMap.get('00') ?? '';
    const transRef = nestedMap.get('02')?.trim() ?? '';
    const bankCode = nestedMap.get('01')?.trim() ?? null;

    let decodedAmount: number | null = null;
    const rawAmount = tagMap.get('54');
    if (rawAmount !== undefined) {
      const parsed = Number.parseFloat(rawAmount);
      if (Number.isFinite(parsed) && parsed > 0) {
        decodedAmount = parsed;
      }
    }

    if (slipVersion === '000001' && /^\d{3}$/.test(bankCode ?? '') && transRef.length >= 6) {
      return {
        isValidSlipQr: true,
        isPromptPayPaymentQr: false,
        transRef,
        bankCode,
        provider: bankCode ? BANK_PROVIDERS[bankCode] ?? null : null,
        decodedAmount,
      };
    }
  }

  return {
    isValidSlipQr: false,
    isPromptPayPaymentQr: false,
    transRef: null,
    bankCode: null,
    decodedAmount: null,
    reason: 'missing_trans_ref',
  };
}
