Build a live popular-vote web application for a school band concert in Thailand using **React + Vite + Tailwind CSS** on the frontend and **Node.js serverless API routes (`/api/*`) on Vercel** backed by **Supabase (PostgreSQL)**.

### 1. Language, Mobile-First Scale & Theme (Critical UI Rules)
- **100% Thai Language UI:** All user-facing labels, buttons, headings, instructions, status screens, error messages, stage labels, and admin controls must be written in natural, friendly **Thai** (e.g., "ส่งดอกกุหลาบ", "อัปโหลดสลิปโอนเงิน", "รีเฟรชคะแนน", "รอเปิดโหวต", "ปิดโหวตแล้ว").
- **Compact Mobile-First Sizing (Anti-Oversized / Anti-Zoom Rules):**
  - Over 95% of users are on smartphones. Design mobile-first (`max-w-md mx-auto` on `/`) with **compact, balanced proportions**—do NOT make giant hero banners, oversized buttons, or massive padding that feels zoomed-in or cramped.
  - Use clean, proportional mobile typography (`14px–16px` body text, `18px–22px` section headings, `12px–13px` badges/captions, `min-h-[44px]` touch targets, `p-3` to `p-4` card padding, and `gap-3` spacing). Ensure all `<input>` fields use `text-base` (`16px`) so iOS Safari never auto-zooms when typing rose quantities or passcodes.
- **Automatic Dark Mode + Manual Theme Toggle:**
  - Automatically respect the phone's system theme (`prefers-color-scheme: dark`) on first load AND include a compact Light/Dark toggle button in the top header (`localStorage` persisted).
  - **Light Mode Palette:** Soft cream/blush background (`#FFF9FC`), crisp white/ice-blue cards (`#FFFFFF` / `#F2FAFF`), Pastel Pink (`#FF8FAB` / `#FFB7D5`), Pastel Cyan/Light Blue (`#72EFDD` / `#A8E6FF`), deep plum ink (`#231942`) borders/text.
  - **Dark Mode Palette:** Deep twilight plum-navy background (`#141122`), elevated dark slate-plum cards (`#1E1933`), glowing pastel pink (`#FF8FAB`) & pastel cyan (`#64DFDF`) accents, soft lavender-white text (`#F8F5FF`), and crisp `2px` pastel/dark pixel borders—never harsh pure `#000000` or unreadable low-contrast text.

### 2. Core Concept, Dynamic PromptPay QR & Anti-Cheat Slip Verification
- Audience members support school bands by sending **Roses** (`1 ดอกกุหลาบ = 5 บาท`).
- Each active band card shows its compact thumbnail, band name, short genre/tagline, and current rose count.
- **Dynamic Client-Side PromptPay QR (When Event Status is `OPEN`):**
  - User selects a band and adjusts the rose quantity via `-`, `+`, quick-pick chips (`1`, `5`, `10`, `20` ดอก), or direct numeric input (minimum `1` rose, calculating `amountThb = roses * 5` live).
  - Generate an EMVCo-compliant Thai **PromptPay QR code** locked to that exact `amountThb` **100% client-side in the browser** using `promptpay-qr` (`generatePayload(promptpayId, { amount: amountThb })`) and `qrcode` (using `VITE_PROMPTPAY_ID` from environment variables). Zero server requests or external APIs for QR generation.
  - Provide a convenient "บันทึก QR" button (downloading the generated canvas as PNG) so mobile users on a single phone can save the QR and import it directly into their Thai banking app.
- **Slip Upload, Mini-QR Decoding & Anti-Cheat Guardrails:**
  - User selects their bank transfer slip image, and the browser **decodes the Mini-QR payload client-side** using `jsQR` (downscaling oversized images onto an HTML `<canvas>` first so mobile phones decode fast without lag), extracts `transRef` (and any readable metadata from the EMVCo/Thai bank Mini-QR payload), and submits `{ bandId, roses, amountThb, transRef, rawPayload, qrDecoded }` to `POST /api/vote`.
  - **Strict Server-Side Verification & Score Integrity (`POST /api/vote`):**
    1. **Duplicate Slip Block:** Enforce `UNIQUE` on `votes.trans_ref`. If the exact `transRef` already exists in the database, reject immediately with `409 Conflict` and show `"สลิปนี้ถูกใช้งานไปแล้ว"`.
    2. **Only `verified` Votes Count Toward Live Scores:** `bands.total_roses` must ONLY include votes with `status = 'verified'`. Never add unverified or flagged votes to the public scoreboard automatically.
    3. **Cropped / Unreadable / Suspicious Slips (`flagged` Queue):**
       - If `jsQR` cannot decode a Mini-QR code from the uploaded image (`qrDecoded === false` or empty `transRef`), or if decoded slip data conflicts with `amountThb` (`roses * 5`), do **not** auto-verify it. Save it with `status = 'flagged'` using a unique generated fallback ref (e.g., `FLAGGED-<timestamp>-<random>`) so `UNIQUE(trans_ref)` never collides, and inform the user in Thai (`"ระบบไม่สามารถอ่าน QR จากสลิปได้ชัดเจน รายการของคุณถูกส่งให้ทีมงานตรวจสอบแล้ว"`).
       - Admins in `/admin` can inspect flagged entries and click **อนุมัติ (Approve -> `'verified'`, adds roses)** or **ยกเลิก (Void/Reject -> `'rejected'`, keeps 0 roses)**.

### 3. Single-Project Route Structure & Passcode Security
Keep everything inside **one React + Vite + Vercel deployment** using sub-routes (with `React.lazy()` code splitting so audience phones never download `/admin` or `/stage` code):
- **`/` (Public Audience App):**
  - Handles three event states returned by `GET /api/scores`:
    1. **`WAITING` ("รอเปิดระบบโหวต"):** Cheerful pastel-pixel waiting screen with concert title, optional scheduled opening time, preview list of competing bands, and a manual **"เช็กสถานะ / รีเฟรช"** button.
    2. **`OPEN` ("กำลังเปิดโหวต"):** Compact band list, current scoreboard with a **"รีเฟรชคะแนน"** button + `"อัปเดตล่าสุดเมื่อ HH:MM:SS"` timestamp, and the PromptPay QR + slip upload drawer/modal.
    3. **`CLOSED` ("ปิดรับโหวตแล้ว"):** Locks voting both in UI and server-side (`HTTP 403` on `POST /api/vote`), displaying final rankings/podium in Thai and a **"รีเฟรชผลคะแนนสุดท้าย"** button.
- **`/stage` (Passcode-Gated AV Stage Scoreboard — 1080p/4K Big Screen):**
  - Gate `/stage` behind the quick passcode screen (`roseprogress12345`) on initial load so audience phones cannot open `/stage` and trigger fast polling.
  - Once unlocked on the 1–2 AV laptops, poll `GET /api/scores` every **2.5–3 seconds** for live auditorium updates.
  - Display live rankings, animated rose counter increments, event status badge, and a QR code linking to the audience voting URL (`/`). Support `?bg=green` (`#00FF00`) and `?bg=dark` (`#141122`) for AV chroma-key/overlay.
- **`/admin` (Admin Dashboard — Server-Verified Passcode):**
  - Require passcode login (`roseprogress12345`, configured via `process.env.ADMIN_PASSCODE`).
  - Store the entered passcode in `sessionStorage` and attach it via header `x-admin-passcode` on all `/api/admin/*` requests. Every `/api/admin/*` route MUST verify `x-admin-passcode === process.env.ADMIN_PASSCODE` on the server before running any database query (do NOT attach global Vercel middleware to static assets).
  - **Admin Features (in Thai):**
    - One-click event status switcher: **รอเปิดโหวต (`waiting`)** / **เปิดโหวต (`open`)** / **ปิดโหวต (`closed`)**, plus optional `opens_at` and `closes_at` timestamps (manual status override always takes priority, with `closes_at` acting as an optional automatic cutoff).
    - **Band Manager:** Pre-seeded initial band list + ability to **เพิ่มวงใหม่ (Add Band)**, **แก้ไขข้อมูลวง (Edit Band)**, and **ซ่อน/เปิดใช้งานวง (Toggle `is_active`)** without deleting existing votes.
    - **Vote Moderation & Cash Booth Mode:** Filterable table of recent slips (`all`, `verified`, `flagged`, `rejected`) showing `trans_ref`, band, roses, THB, status, and timestamp; one-click **อนุมัติ (Approve)** / **ยกเลิก (Void/Reject)** with accurate `total_roses` recalculation (summing only `status = 'verified'` votes); **เพิ่มคะแนนหน้างาน (Manual Cash/Booth Roses)**; and **ส่งออก CSV (Export CSV)**.

### 4. Vercel Hobby Quota & CPU Guardrails ($0 Free Tier Safe)
Built for ~4,000 concurrent students over 3–4 hours on **Vercel Hobby ($0 — 1M CDN Requests, 100 GB Data Transfer, 4h Fluid Active CPU)** + **Supabase Free ($0)**:
- **Audience phones (`/`) do NOT run background `setInterval` polling.** Fetch `GET /api/scores` only: (1) on initial load, (2) automatically right after `POST /api/vote` succeeds, and (3) when the user taps **"รีเฟรชคะแนน"** / **"เช็กสถานะ"**.
- Keep `GET /api/scores` fast and lightweight (single clean query + `Cache-Control: public, s-maxage=2, stale-while-revalidate=4`) so **Fluid Active CPU** stays near zero even during peak traffic.
- Lazy-load `jsQR` only when the slip upload modal opens.
- Serve pre-compressed static band images via plain `<img>` tags (do NOT use Vercel `<Image>` optimization transforms).

### 5. Database Schema (Supabase PostgreSQL)
Provide complete SQL + seed data:
- `bands`: `id` (text PK), `name` (text not null), `tagline` (text), `image_url` (text), `sort_order` (integer default 0), `is_active` (boolean default true), `total_roses` (bigint default 0), `created_at` (timestamptz default now()).
- `votes`: `id` (uuid PK default gen_random_uuid()), `band_id` (text FK -> `bands.id`), `roses` (integer not null check `roses > 0`), `amount_thb` (numeric not null check `amount_thb > 0`), `trans_ref` (text not null unique), `raw_payload` (text), `status` (text not null default `'verified'`), `created_at` (timestamptz default now()).
- `event_settings`: `id` (integer PK default 1), `event_title` (text not null default `'โหวตวงดนตรีขวัญใจมหาชน'`), `status` (text not null default `'waiting'`), `opens_at` (timestamptz), `closes_at` (timestamptz), `updated_at` (timestamptz default now()).
- Enforce `UNIQUE` on `votes.trans_ref` so duplicate slips return `409 Conflict` with a clear Thai notice (`"สลิปนี้ถูกใช้งานไปแล้ว"`).

### 6. Visual Direction: Pastel Arcade / Pixel Style (Not a Mario Clone)
- Use a crisp pixel font (`'Silkscreen'` for English/numbers) paired with `'Kanit'` or `'IBM Plex Sans Thai'` so Thai script looks sharp, clean, and legible at compact mobile sizes.
- Use crisp `2px` pixel borders, subtle `3px 3px 0px` offset pixel shadows, and original pixel-art SVG icons (pixel rose, pixel crown, pixel music note, sun/moon dark-mode icon)—**no** Mario characters, blocks, or copyrighted sprites.
- Keep animations subtle and lightweight (gentle hover/tap press, brief pop when a vote succeeds—no heavy loops or clutter).

### 7. Deliverables Expected
1. Clean React + Vite + Tailwind + Vercel `/api/*` project structure.
2. Complete Supabase SQL schema + seed script with sample Thai school bands.
3. All Vercel Node.js API endpoints (`GET /api/scores`, `POST /api/vote`, and `/api/admin/*`) with `ADMIN_PASSCODE` verification (`roseprogress12345` in `.env.example`).
4. Client-side PromptPay QR generator (with "บันทึก QR" PNG download) and lazy-loaded `jsQR` slip decoder.
5. Complete Thai UI for `/` (`WAITING`, `OPEN`, `CLOSED` + Light/Dark mode), `/stage` (passcode-unlocked 2.5s live scoreboard), and `/admin` (full control panel including flagged slip review).