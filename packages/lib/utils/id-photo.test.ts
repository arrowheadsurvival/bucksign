import { createHash } from 'node:crypto';

import { FieldType } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import {
  ZDocumentAuditLogEventDocumentFieldInsertedSchema,
  ZDocumentAuditLogEventDocumentFieldPrefilledSchema,
} from '../types/document-audit-logs';
import { ZEnvelopeFieldAndMetaSchema, ZFieldMetaSchema } from '../types/field-meta';
import { isRequiredField } from './advanced-fields-helpers';
import {
  hashIdPhoto,
  ID_PHOTO_MAX_LENGTH,
  stripOtherRecipientsIdPhotos,
  toIdPhotoAuditValue,
  validateIdPhotoValue,
} from './id-photo';

// 1x1 PNG and a tiny JPEG header (enough bytes for sniffing).
const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64',
);
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);

const PNG_DATA_URL = `data:image/png;base64,${PNG_BYTES.toString('base64')}`;
const JPEG_DATA_URL = `data:image/jpeg;base64,${JPEG_BYTES.toString('base64')}`;

describe('validateIdPhotoValue', () => {
  it('accepts a real PNG data URL', () => {
    expect(validateIdPhotoValue(PNG_DATA_URL)).toEqual({ ok: true, mime: 'image/png' });
  });

  it('accepts a real JPEG data URL', () => {
    expect(validateIdPhotoValue(JPEG_DATA_URL)).toEqual({ ok: true, mime: 'image/jpeg' });
  });

  it('rejects empty, non-string and plain text values', () => {
    expect(validateIdPhotoValue('').ok).toBe(false);
    expect(validateIdPhotoValue(null).ok).toBe(false);
    expect(validateIdPhotoValue(42).ok).toBe(false);
    expect(validateIdPhotoValue('JD').ok).toBe(false);
  });

  it('rejects other image types (gif, svg, webp)', () => {
    expect(validateIdPhotoValue(`data:image/gif;base64,${Buffer.from('GIF89a').toString('base64')}`).ok).toBe(false);
    expect(validateIdPhotoValue(`data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}`).ok).toBe(
      false,
    );
    expect(validateIdPhotoValue(`data:image/webp;base64,${Buffer.from('RIFF0000WEBP').toString('base64')}`).ok).toBe(
      false,
    );
  });

  it('sniffs the bytes: a declared PNG that is really something else is rejected', () => {
    const fake = `data:image/png;base64,${Buffer.from('<script>alert(1)</script>').toString('base64')}`;
    expect(validateIdPhotoValue(fake).ok).toBe(false);
  });

  it('sniffs the bytes: declared type must match the real type', () => {
    const jpegCalledPng = `data:image/png;base64,${JPEG_BYTES.toString('base64')}`;
    expect(validateIdPhotoValue(jpegCalledPng).ok).toBe(false);
  });

  it('rejects anything over the 2,000,000 character cap', () => {
    const padding = 'A'.repeat(ID_PHOTO_MAX_LENGTH);
    expect(validateIdPhotoValue(`${PNG_DATA_URL}${padding}`).ok).toBe(false);
  });

  it('rejects broken base64', () => {
    expect(validateIdPhotoValue('data:image/png;base64,%%%%').ok).toBe(false);
  });
});

describe('audit value', () => {
  it('stores "[photo]" plus the sha256 of the image bytes, never the image', () => {
    const value = toIdPhotoAuditValue(PNG_DATA_URL);
    const expected = createHash('sha256').update(PNG_BYTES).digest('hex');

    expect(value).toBe(`[photo] sha256:${expected}`);
    expect(hashIdPhoto(PNG_DATA_URL)).toBe(expected);
    expect(value).not.toContain('base64');
    expect(value.length).toBeLessThan(100);
  });

  it('is empty for an empty value', () => {
    expect(toIdPhotoAuditValue('')).toBe('');
    expect(toIdPhotoAuditValue(null)).toBe('');
  });

  it('parses in the FIELD_INSERTED and FIELD_PREFILLED audit schemas', () => {
    const base = {
      recipientEmail: 'pat.lane@example.test',
      recipientName: 'Pat Lane',
      recipientId: 1,
      recipientRole: 'SIGNER',
      fieldId: 'abc',
      field: { type: FieldType.ID_PHOTO, data: toIdPhotoAuditValue(PNG_DATA_URL) },
    };

    expect(
      ZDocumentAuditLogEventDocumentFieldInsertedSchema.safeParse({ type: 'DOCUMENT_FIELD_INSERTED', data: base })
        .success,
    ).toBe(true);
    expect(
      ZDocumentAuditLogEventDocumentFieldPrefilledSchema.safeParse({ type: 'DOCUMENT_FIELD_PREFILLED', data: base })
        .success,
    ).toBe(true);
  });
});

describe('field meta', () => {
  it('ID_PHOTO is in the field meta unions with label + required defaults', () => {
    const parsed = ZEnvelopeFieldAndMetaSchema.parse({ type: FieldType.ID_PHOTO });

    expect(parsed.fieldMeta).toEqual({ type: 'id_photo', label: 'ID photo', required: true });
    expect(ZFieldMetaSchema.parse({ type: 'id_photo', label: 'Driver licence', required: false })).toEqual({
      type: 'id_photo',
      label: 'Driver licence',
      required: false,
    });
  });

  it('is required unless the sender turned Required off', () => {
    const field = (fieldMeta: unknown) =>
      ({ type: FieldType.ID_PHOTO, fieldMeta }) as unknown as Parameters<typeof isRequiredField>[0];

    expect(isRequiredField(field(null))).toBe(true);
    expect(isRequiredField(field({ type: 'id_photo', required: true }))).toBe(true);
    expect(isRequiredField(field({ type: 'id_photo', required: false }))).toBe(false);
  });
});

describe('stripOtherRecipientsIdPhotos', () => {
  it("blanks other recipients' ID photos and keeps the viewer's own", () => {
    const fields = [
      { id: 1, type: 'ID_PHOTO', recipientId: 10, customText: PNG_DATA_URL, inserted: true },
      { id: 2, type: 'ID_PHOTO', recipientId: 11, customText: JPEG_DATA_URL, inserted: true },
      { id: 3, type: 'TEXT', recipientId: 11, customText: 'hello', inserted: true },
    ];

    const result = stripOtherRecipientsIdPhotos(fields, 10);

    expect(result[0].customText).toBe(PNG_DATA_URL);
    expect(result[1].customText).toBe('');
    expect(result[1].inserted).toBe(true);
    expect(result[2].customText).toBe('hello');
  });
});
