-- Sample Thai School Band Concert Seed Data
-- Run after supabase/schema.sql

insert into public.event_settings (id, event_title, status, opens_at, closes_at)
values (
  1,
  'โหวตวงดนตรีขวัญใจมหาชน 2026',
  'waiting',
  null,
  null
)
on conflict (id) do update
set event_title = excluded.event_title;

insert into public.bands (id, name, tagline, image_url, sort_order, is_active, total_roses)
values
  (
    'band-pastel-echo',
    'Pastel Echo (พาสเทล เอคโค่)',
    'Indie Pop • สดใสชวนโยก',
    '/bands/band-1.svg',
    1,
    true,
    0
  ),
  (
    'band-noon-sky',
    'ฟ้าหลังเที่ยง (Noon Sky)',
    'Modern Rock • กีตาร์เดือดจังหวะแน่น',
    '/bands/band-2.svg',
    2,
    true,
    0
  ),
  (
    'band-chaba-groove',
    'ชบากรู๊ฟ (Chaba Groove)',
    'City Pop & Funk • เบสหนึบติดหู',
    '/bands/band-3.svg',
    3,
    true,
    0
  ),
  (
    'band-midnight-bell',
    'เสียงกริ่งหลังเลิกเรียน',
    'Alternative Rock • เมโลดี้ซึ้งพลังเต็มร้อย',
    '/bands/band-4.svg',
    4,
    true,
    0
  ),
  (
    'band-soda-mint',
    'Soda Mint Club',
    'Synth Pop • ซาวด์ย้อนยุคสุดคิวท์',
    '/bands/band-5.svg',
    5,
    true,
    0
  ),
  (
    'band-velvet-uniform',
    'สูทนักเรียนสีชมพู',
    'Acoustic Soul • ประสานเสียงสุดละมุน',
    '/bands/band-6.svg',
    6,
    true,
    0
  )
on conflict (id) do update
set
  name = excluded.name,
  tagline = excluded.tagline,
  image_url = excluded.image_url,
  sort_order = excluded.sort_order,
  is_active = excluded.is_active;

-- Sample votes with OCR evidence columns
-- Row 1: verified slip — strong OCR match, amount confirmed
insert into public.votes
  (id, band_id, roses, amount_thb, trans_ref, raw_payload, status,
   ocr_match_pct, ocr_detected_amount, review_reason)
values
  (
    '00000000-0000-0000-0000-000000000001',
    'band-pastel-echo',
    5,
    50,
    'REF-SEED-001',
    null,
    'verified',
    75,
    50,
    'ocr_verified'
  )
on conflict (id) do update
set
  ocr_match_pct       = excluded.ocr_match_pct,
  ocr_detected_amount = excluded.ocr_detected_amount,
  review_reason       = excluded.review_reason;

-- Row 2: flagged slip — partial OCR match, amount unreadable
insert into public.votes
  (id, band_id, roses, amount_thb, trans_ref, raw_payload, status,
   ocr_match_pct, ocr_detected_amount, review_reason)
values
  (
    '00000000-0000-0000-0000-000000000002',
    'band-noon-sky',
    5,
    50,
    'REF-SEED-002',
    null,
    'flagged',
    30,
    null,
    'amount_null'
  )
on conflict (id) do update
set
  ocr_match_pct       = excluded.ocr_match_pct,
  ocr_detected_amount = excluded.ocr_detected_amount,
  review_reason       = excluded.review_reason;

-- Row 3: cash-booth entry — no OCR evidence (all three columns are NULL)
insert into public.votes
  (id, band_id, roses, amount_thb, trans_ref, raw_payload, status,
   ocr_match_pct, ocr_detected_amount, review_reason)
values
  (
    '00000000-0000-0000-0000-000000000003',
    'band-chaba-groove',
    10,
    100,
    'REF-SEED-CASH-001',
    null,
    'verified',
    null,
    null,
    null
  )
on conflict (id) do update
set
  ocr_match_pct       = excluded.ocr_match_pct,
  ocr_detected_amount = excluded.ocr_detected_amount,
  review_reason       = excluded.review_reason;
