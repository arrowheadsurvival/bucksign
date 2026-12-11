import sharp from 'sharp';

import type { IdPhotoValidation } from '../../utils/id-photo';
import { ID_PHOTO_UNREADABLE_NOTE, ID_PHOTO_UNREADABLE_REASON, validateIdPhotoValue } from '../../utils/id-photo';

/**
 * (#285) Server-side check of an ID photo: the quick checks of `validateIdPhotoValue` (size, data URL, first bytes)
 * plus a full decode of the whole image with sharp. A file that starts like a PNG/JPEG but is broken or cut off is
 * refused here. Kept apart from `validateIdPhotoValue` because that one also runs in the browser, where sharp
 * (a native module) is not available.
 */
export const validateIdPhotoImage = async (value: unknown): Promise<IdPhotoValidation> => {
  const basic = validateIdPhotoValue(value);

  if (!basic.ok || typeof value !== 'string') {
    return basic;
  }

  const bytes = Buffer.from(value.slice(value.indexOf(',') + 1), 'base64');

  try {
    // failOn 'warning' (the strictest level) also refuses truncated or partly corrupt files.
    const image = sharp(bytes, { failOn: 'warning' });
    const metadata = await image.metadata();

    const expectedFormat = basic.mime === 'image/png' ? 'png' : 'jpeg';

    if (metadata.format !== expectedFormat || !metadata.width || !metadata.height) {
      return { ok: false, reason: ID_PHOTO_UNREADABLE_REASON };
    }

    // Decode every pixel; this is what catches garbage after a valid header.
    await image.raw().toBuffer();
  } catch {
    return { ok: false, reason: ID_PHOTO_UNREADABLE_REASON };
  }

  return basic;
};

/**
 * (#285) Before sealing: any filled ID photo that does not fully decode is swapped for a short note, so a bad image
 * that somehow got stored never stops the document (or its certificate) from being sealed.
 */
export const prepareIdPhotoFieldsForSeal = async <T extends { type: string; inserted: boolean; customText: string }>(
  fields: T[],
): Promise<T[]> =>
  await Promise.all(
    fields.map(async (field) => {
      if (field.type !== 'ID_PHOTO' || !field.inserted || !field.customText) {
        return field;
      }

      const result = await validateIdPhotoImage(field.customText);

      return result.ok ? field : { ...field, customText: ID_PHOTO_UNREADABLE_NOTE };
    }),
  );
