# Slip Verification Fixes Applied

## Files Updated:
1. ✅ src/lib/ocrMatcher.ts - Enhanced amount parsing with 4-strategy fallback
2. ✅ api/_lib/voteDecision.ts - Fixed 3-tier decision logic (0-50% reject, 51-69% review, 70%+ auto-approve)
3. ✅ supabase/schema.sql - Added ocr_raw_text VARCHAR(2000) column
4. ✅ src/types.ts - Added ocr_raw_text field to VoteRecord
5. ✅ src/lib/slipParser.ts - Added ocrRawText field to OcrSlipResult interface and all return statements
6. ✅ api/vote.ts - Added ocrRawText sanitization and storage in both verified and flagged inserts

## ⚠️ MANUAL FIX REQUIRED: src/components/VoteModal.tsx

Add ONE line to the fetch body (around line 211):

```typescript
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
  ocrRawText: ocrResult?.ocrRawText ?? '',  // <-- ADD THIS LINE
}),
```

## 📝 SQL Migration to Run:

Run this in your Supabase SQL Editor:

```sql
alter table public.votes add column if not exists ocr_raw_text varchar(2000);
```

## ✨ What These Changes Do:

1. **Enhanced Amount Parsing** - Now supports 4 extraction strategies for various bank layouts
2. **Fixed Decision Logic** - 70%+ match with receiver name = auto-approve (amount validation at this tier)
3. **Raw Text Logging** - Stores first 2000 chars of OCR text for debugging amount parsing failures
4. **Multi-line & Multi-language Support** - Works with Thai/English mixed layouts across all banks

After applying VoteModal.tsx fix and running SQL migration, your slip verification will work correctly!
