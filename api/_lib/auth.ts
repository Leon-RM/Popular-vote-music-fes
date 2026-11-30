import crypto from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';

export function verifyAdminPasscode(req: VercelRequest): boolean {
  const expected = process.env.ADMIN_PASSCODE;
  if (!expected) {
    return false;
  }

  const headerVal = req.headers['x-admin-passcode'];
  const provided = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  if (!provided || typeof provided !== 'string') {
    return false;
  }

  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

export function requireAdmin(req: VercelRequest, res: VercelResponse): boolean {
  if (!process.env.ADMIN_PASSCODE) {
    res.status(500).json({ error: 'ยังไม่ได้ตั้งค่า ADMIN_PASSCODE บนเซิร์ฟเวอร์' });
    return false;
  }

  if (!verifyAdminPasscode(req)) {
    res.status(401).json({ error: 'รหัสผ่านผู้ดูแลไม่ถูกต้อง' });
    return false;
  }

  return true;
}
