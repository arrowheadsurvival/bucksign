import { sha256 } from '@noble/hashes/sha2';
import { bytesToHex } from '@noble/hashes/utils';

/**
 * (#285) ID photo field helpers, shared by the signer UI, the sign routes and the audit log.
 *
 * The photo is stored as a data URL in `Field.customText`, the same way drawn initials are.
 */

/** Largest accepted data URL, in characters (same cap as drawn initials). */
export const ID_PHOTO_MAX_LENGTH = 2_000_000;

/** Longest side, in pixels, the signer UI scales a photo down to before upload. */
export const ID_PHOTO_MAX_DIMENSION = 1200;

/** Written in the box / on the certificate instead of an ID photo that cannot be decoded, so sealing never fails. */
export const ID_PHOTO_UNREADABLE_NOTE = '[photo could not be shown]';

/** Message for a photo whose bytes look right at the start but do not decode as a whole image. */
export const ID_PHOTO_UNREADABLE_REASON = 'ID photo could not be read. Please take or upload the photo again.';

const DATA_URL_PATTERN = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/;

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_MAGIC = [0xff, 0xd8, 0xff];

export type IdPhotoMime = 'image/png' | 'image/jpeg';

const decodeBase64 = (base64: string, maxBytes?: number): Uint8Array => {
  // Only decode what is needed for sniffing when maxBytes is given (4 base64 chars = 3 bytes).
  const slice = maxBytes ? base64.slice(0, Math.ceil(maxBytes / 3) * 4) : base64;
  const binary = atob(slice);
  const bytes = new Uint8Array(binary.length);

  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  return bytes;
};

const startsWith = (bytes: Uint8Array, magic: number[]) =>
  bytes.length >= magic.length && magic.every((b, i) => bytes[i] === b);

/**
 * Sniff the real image type from the first bytes. Returns null for anything that is not PNG or JPEG.
 */
export const sniffIdPhotoMime = (bytes: Uint8Array): IdPhotoMime | null => {
  if (startsWith(bytes, PNG_MAGIC)) {
    return 'image/png';
  }

  if (startsWith(bytes, JPEG_MAGIC)) {
    return 'image/jpeg';
  }

  return null;
};

export type IdPhotoValidation = { ok: true; mime: IdPhotoMime } | { ok: false; reason: string };

/**
 * Validate an ID photo value: a PNG or JPEG data URL, at most ID_PHOTO_MAX_LENGTH characters, whose bytes really are
 * the declared type (the declared MIME must match the sniffed one).
 */
export const validateIdPhotoValue = (value: unknown): IdPhotoValidation => {
  if (typeof value !== 'string' || value.length === 0) {
    return { ok: false, reason: 'ID photo is required' };
  }

  if (value.length > ID_PHOTO_MAX_LENGTH) {
    return { ok: false, reason: 'ID photo is too large' };
  }

  const match = DATA_URL_PATTERN.exec(value);

  if (!match) {
    return { ok: false, reason: 'ID photo must be a PNG or JPEG image' };
  }

  const declared: IdPhotoMime = match[1] === 'png' ? 'image/png' : 'image/jpeg';

  let sniffed: IdPhotoMime | null = null;

  try {
    sniffed = sniffIdPhotoMime(decodeBase64(match[2], 16));
  } catch {
    sniffed = null;
  }

  if (!sniffed || sniffed !== declared) {
    return { ok: false, reason: 'ID photo must be a PNG or JPEG image' };
  }

  return { ok: true, mime: sniffed };
};

export const isIdPhotoDataUrl = (value: unknown): value is string => validateIdPhotoValue(value).ok;

/**
 * SHA-256 (hex) of the image bytes inside an ID photo data URL.
 */
export const hashIdPhoto = (value: string): string => {
  const match = DATA_URL_PATTERN.exec(value);
  const bytes = match ? decodeBase64(match[2]) : new TextEncoder().encode(value);

  return bytesToHex(sha256(bytes));
};

/**
 * What the audit log stores for an ID photo: a marker plus the hash, never the image itself.
 */
export const toIdPhotoAuditValue = (value: string | null | undefined): string => {
  if (!value) {
    return '';
  }

  return `[photo] sha256:${hashIdPhoto(value)}`;
};

/**
 * (#285) Privacy: a signer may only see their own ID photo. For every ID_PHOTO field that belongs to another
 * recipient, the photo (customText) is blanked. `inserted` is kept so the page can still show it was added.
 */
export const stripOtherRecipientsIdPhotos = <
  T extends { type: string; recipientId: number | null; customText: string },
>(
  fields: T[],
  viewerRecipientId: number | null | undefined,
): T[] =>
  fields.map((field) =>
    field.type === 'ID_PHOTO' && field.recipientId !== viewerRecipientId ? { ...field, customText: '' } : field,
  );
