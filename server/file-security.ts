import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface MagicValidationResult {
  valid: boolean;
  detectedType: string | null;
  error?: string;
}

const BINARY_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.pdf', '.zip', '.docx', '.xlsx', '.mp4',
]);

function startsWithBytes(buf: Buffer, bytes: number[], offset = 0): boolean {
  if (buf.length < offset + bytes.length) return false;
  for (let i = 0; i < bytes.length; i++) {
    if (buf[offset + i] !== bytes[i]) return false;
  }
  return true;
}

export function detectMagicType(buf: Buffer): string | null {
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (startsWithBytes(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  // JPEG: FF D8 FF
  if (startsWithBytes(buf, [0xff, 0xd8, 0xff])) return 'jpg';
  // GIF: GIF87a or GIF89a
  if (buf.length >= 6) {
    const head = buf.subarray(0, 6).toString('ascii');
    if (head === 'GIF87a' || head === 'GIF89a') return 'gif';
  }
  // PDF: %PDF-
  if (buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-') return 'pdf';
  // ZIP (also DOCX, XLSX): PK\x03\x04, PK\x05\x06, or PK\x07\x08
  if (
    startsWithBytes(buf, [0x50, 0x4b, 0x03, 0x04]) ||
    startsWithBytes(buf, [0x50, 0x4b, 0x05, 0x06]) ||
    startsWithBytes(buf, [0x50, 0x4b, 0x07, 0x08])
  ) {
    return 'zip';
  }
  // MP4: 'ftyp' at byte offset 4
  if (buf.length >= 12 && buf.subarray(4, 8).toString('ascii') === 'ftyp') return 'mp4';

  return null;
}

/**
 * Validates file content against expected Magic Bytes for PNG, JPG, GIF, PDF, ZIP (incl. DOCX/XLSX), and MP4.
 * Rejects mismatches when a binary extension or MIME type is claimed.
 */
export function validateMagicBytesBuffer(buf: Buffer, ext: string, mime: string): MagicValidationResult {
  const lowerExt = ext.toLowerCase();
  const lowerMime = (mime || '').toLowerCase();
  const detected = detectMagicType(buf);

  if (lowerExt === '.svg' || lowerMime.includes('svg')) {
    return { valid: false, detectedType: null, error: 'SVG uploads are not permitted.' };
  }

  const expectsBinary =
    BINARY_EXTS.has(lowerExt) ||
    lowerMime === 'image/png' ||
    lowerMime === 'image/jpeg' ||
    lowerMime === 'image/gif' ||
    lowerMime === 'application/pdf' ||
    lowerMime === 'application/zip' ||
    lowerMime === 'application/x-zip-compressed' ||
    lowerMime === 'video/mp4';

  if (!expectsBinary) {
    return { valid: true, detectedType: detected };
  }

  const expectedType =
    lowerExt === '.png' || lowerMime === 'image/png'
      ? 'png'
      : lowerExt === '.jpg' || lowerExt === '.jpeg' || lowerMime === 'image/jpeg'
        ? 'jpg'
        : lowerExt === '.gif' || lowerMime === 'image/gif'
          ? 'gif'
          : lowerExt === '.pdf' || lowerMime === 'application/pdf'
            ? 'pdf'
            : lowerExt === '.zip' || lowerExt === '.docx' || lowerExt === '.xlsx' || lowerMime.includes('zip')
              ? 'zip'
              : lowerExt === '.mp4' || lowerMime === 'video/mp4'
                ? 'mp4'
                : null;

  if (expectedType && detected !== expectedType) {
    return {
      valid: false,
      detectedType: detected,
      error: `File content does not match expected ${expectedType.toUpperCase()} signature.`,
    };
  }

  return { valid: true, detectedType: detected };
}

export function validateMagicBytesFile(filePath: string, ext: string, mime: string): MagicValidationResult {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(32);
    const bytesRead = fs.readSync(fd, buf, 0, 32, 0);
    return validateMagicBytesBuffer(buf.subarray(0, bytesRead), ext, mime);
  } finally {
    fs.closeSync(fd);
  }
}

export function sanitizeFilename(rawName: string): string {
  const base = path.basename(String(rawName || 'attachment').replace(/\\/g, '/'));
  // Strip control characters, path separators, quotes, angle brackets, and leading dots
  const cleaned = base
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*]/g, '_')
    .replace(/^\.+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  const limited = cleaned.slice(0, 140);
  return limited || 'attachment';
}

/**
 * Determines whether a file MIME type / extension may be rendered inline.
 * Explicitly disallows SVG and HTML to prevent active XSS execution.
 */
export function isSafeInlineMime(mime: string, originalName = ''): boolean {
  const m = (mime || '').toLowerCase();
  const ext = path.extname(originalName).toLowerCase();
  if (m.includes('svg') || m.includes('html') || ext === '.svg' || ext === '.html' || ext === '.htm') {
    return false;
  }
  if (m.startsWith('image/')) return m === 'image/png' || m === 'image/jpeg' || m === 'image/gif' || m === 'image/webp';
  if (m === 'application/pdf') return true;
  if (m === 'text/plain' || m === 'text/markdown' || m === 'text/csv') return true;
  return false;
}

export function computeFileSha256(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const data = fs.readFileSync(filePath);
  hash.update(data);
  return hash.digest('hex');
}
