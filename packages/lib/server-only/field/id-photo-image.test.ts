import { PDFDocument } from '@cantoo/pdf-lib';
import { FieldType } from '@prisma/client';
import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';

import { AppError } from '../../errors/app-error';
import { ID_PHOTO_UNREADABLE_NOTE, ID_PHOTO_UNREADABLE_REASON, validateIdPhotoValue } from '../../utils/id-photo';
import { embedImageOrNull } from '../pdf/embed-image-or-null';
import { assertIdPhotoAllowed, ID_PHOTO_V2_ONLY_MESSAGE } from './assert-id-photo-allowed';
import { prepareIdPhotoFieldsForSeal, validateIdPhotoImage } from './id-photo-image';

const toDataUrl = (mime: 'png' | 'jpeg', bytes: Buffer) => `data:image/${mime};base64,${bytes.toString('base64')}`;

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

let pngDataUrl = '';
let jpegDataUrl = '';
let jpegBytes = Buffer.alloc(0);

beforeAll(async () => {
  const base = sharp({ create: { width: 64, height: 40, channels: 3, background: { r: 30, g: 90, b: 200 } } });

  pngDataUrl = toDataUrl('png', await base.clone().png().toBuffer());
  jpegBytes = await base.clone().jpeg({ quality: 80 }).toBuffer();
  jpegDataUrl = toDataUrl('jpeg', jpegBytes);
});

describe('validateIdPhotoImage (full decode at sign time)', () => {
  it('accepts a real PNG and a real JPEG', async () => {
    expect(await validateIdPhotoImage(pngDataUrl)).toEqual({ ok: true, mime: 'image/png' });
    expect(await validateIdPhotoImage(jpegDataUrl)).toEqual({ ok: true, mime: 'image/jpeg' });
  });

  it('refuses a valid PNG header followed by garbage (the quick check alone lets it through)', async () => {
    const fake = toDataUrl('png', Buffer.concat([PNG_MAGIC, Buffer.from('this is not really an image at all')]));

    expect(validateIdPhotoValue(fake).ok).toBe(true);
    expect(await validateIdPhotoImage(fake)).toEqual({ ok: false, reason: ID_PHOTO_UNREADABLE_REASON });
  });

  it('refuses a JPEG that is cut off halfway', async () => {
    const truncated = toDataUrl('jpeg', jpegBytes.subarray(0, Math.floor(jpegBytes.length / 2)));

    expect(validateIdPhotoValue(truncated).ok).toBe(true);
    expect((await validateIdPhotoImage(truncated)).ok).toBe(false);
  });

  it('still refuses what the quick check refuses', async () => {
    expect((await validateIdPhotoImage('')).ok).toBe(false);
    expect((await validateIdPhotoImage('data:image/gif;base64,R0lGODlh')).ok).toBe(false);
  });
});

describe('prepareIdPhotoFieldsForSeal', () => {
  it('swaps a stored photo that will not decode for a note and keeps everything else', async () => {
    const bad = toDataUrl('png', Buffer.concat([PNG_MAGIC, Buffer.from('garbage')]));

    const fields = [
      { id: 1, type: FieldType.ID_PHOTO, inserted: true, customText: bad },
      { id: 2, type: FieldType.ID_PHOTO, inserted: true, customText: jpegDataUrl },
      { id: 3, type: FieldType.ID_PHOTO, inserted: false, customText: '' },
      { id: 4, type: FieldType.TEXT, inserted: true, customText: 'hello' },
    ];

    const result = await prepareIdPhotoFieldsForSeal(fields);

    expect(result[0].customText).toBe(ID_PHOTO_UNREADABLE_NOTE);
    expect(result[1].customText).toBe(jpegDataUrl);
    expect(result[2]).toBe(fields[2]);
    expect(result[3]).toBe(fields[3]);
  });
});

describe('embedImageOrNull (v1 / legacy PDF stamp)', () => {
  it('embeds good images and returns null for a broken one instead of throwing', async () => {
    const pdf = await PDFDocument.create();

    expect(await embedImageOrNull(pdf, pngDataUrl)).not.toBeNull();
    expect(await embedImageOrNull(pdf, jpegDataUrl)).not.toBeNull();
    expect(
      await embedImageOrNull(pdf, toDataUrl('png', Buffer.concat([PNG_MAGIC, Buffer.from('garbage')]))),
    ).toBeNull();
    expect(await embedImageOrNull(pdf, '')).toBeNull();
  });
});

describe('assertIdPhotoAllowed (v2 envelopes only)', () => {
  it('lets v2 envelopes have ID photos', () => {
    expect(() => assertIdPhotoAllowed(2, [{ type: FieldType.ID_PHOTO }])).not.toThrow();
  });

  it('refuses ID photos on v1 envelopes with a 400', () => {
    let error: unknown = null;

    try {
      assertIdPhotoAllowed(1, [{ type: FieldType.TEXT }, { type: FieldType.ID_PHOTO }]);
    } catch (err) {
      error = err;
    }

    expect(error).toBeInstanceOf(AppError);
    expect(AppError.toRestAPIError(error).status).toBe(400);
    expect((error as AppError).message).toBe(ID_PHOTO_V2_ONLY_MESSAGE);
  });

  it('leaves v1 envelopes without ID photos alone', () => {
    expect(() => assertIdPhotoAllowed(1, [{ type: FieldType.TEXT }, { type: FieldType.SIGNATURE }])).not.toThrow();
  });
});
