export type EventStatus = 'waiting' | 'open' | 'closed';

export interface PublicEventInfo {
  id?: number;
  event_title: string;
  status: EventStatus;
  opens_at: string | null;
  closes_at: string | null;
  updated_at: string;
  is_archived?: boolean;
  archived_at?: string | null;
}

export interface BandItem {
  id: string;
  event_id?: number;
  name: string;
  tagline: string | null;
  image_url: string | null;
  sort_order: number;
  total_roses: number;
  is_active?: boolean;
  created_at?: string;
}

export interface ScoresResponse {
  event: PublicEventInfo;
  bands: BandItem[];
  serverTime: string;
}

export type VoteStatus = 'verified' | 'flagged' | 'rejected';

export type OcrReason =
  | 'ocr_verified'
  | 'partial_match'
  | 'no_match'
  | 'amount_low'
  | 'amount_mismatch'
  | 'amount_null'
  | 'ocr_failed'
  | 'promptpay_qr'
  | 'no_qr'
  | 'ref_mismatch'
  | 'cash_booth'
  | 'admin_approved'
  | 'admin_rejected';

export interface VoteRecord {
  id: string;
  event_id?: number;
  band_id: string;
  roses: number;
  amount_thb: number;
  trans_ref: string;
  raw_payload?: string | null;
  status: VoteStatus;
  created_at: string;
  ocr_match_pct: number | null;
  ocr_detected_amount: number | null;
  review_reason: string | null;
  ocr_raw_text: string | null;
}

export interface ArchivedEventItem {
  id: number;
  event_title: string;
  status: EventStatus;
  archived_at: string | null;
  updated_at: string;
  bandCount: number;
  verifiedRoses: number;
  verifiedThb: number;
}

export interface AdminOverviewResponse {
  event: (PublicEventInfo & {
    id: number;
    effective_status: EventStatus;
    is_archived: boolean;
    archived_at: string | null;
  }) | null;
  archivedEvents: ArchivedEventItem[];
  bands: BandItem[];
  votes: VoteRecord[];
  summary: {
    verifiedCount: number;
    flaggedCount: number;
    rejectedCount: number;
    verifiedRoses: number;
    verifiedThb: number;
  };
}
