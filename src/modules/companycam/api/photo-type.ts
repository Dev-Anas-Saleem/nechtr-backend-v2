import type { PhotoContentType } from '../../media/media.dto.js';

/** The photo format of a file by its first bytes, or null when renders can't use it (HEIC). */
export function photoTypeOf(body: Uint8Array): PhotoContentType | null {
  const head = Buffer.from(body.subarray(0, 12));

  if (head.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) {
    return 'image/jpeg';
  }

  if (head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }

  if (head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP') {
    return 'image/webp';
  }

  return null;
}
