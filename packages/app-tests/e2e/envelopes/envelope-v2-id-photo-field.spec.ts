/**
 * (#285) ID photo field, end to end on a V2 envelope:
 * upload -> shows on the page -> sealed PDF has the image -> certificate thumbnail -> audit has [photo]+hash
 * -> a second recipient never receives the first one's photo -> API v1 rejects ID_PHOTO.
 *
 * Lab only: fake people, @example.test addresses, local SMTP sink.
 */
import { createHash } from 'node:crypto';

import { NEXT_PUBLIC_WEBAPP_URL } from '@documenso/lib/constants/app';
import { getEnvelopeForRecipientSigning } from '@documenso/lib/server-only/envelope/get-envelope-for-recipient-signing';
import { getCompletedFieldsForToken } from '@documenso/lib/server-only/field/get-completed-fields-for-token';
import { getFieldsForToken } from '@documenso/lib/server-only/field/get-fields-for-token';
import { getFileServerSide } from '@documenso/lib/universal/upload/get-file.server';
import { mapSecondaryIdToDocumentId } from '@documenso/lib/utils/envelope';
import { prisma } from '@documenso/prisma';
import { createCanvas } from '@napi-rs/canvas';
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { DocumentStatus, FieldType } from '@prisma/client';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PNG } from 'pngjs';

import { apiSeedDraftDocument, apiSeedPendingDocument } from '../fixtures/api-seeds';

const WEBAPP_BASE_URL = NEXT_PUBLIC_WEBAPP_URL();
const PDF_PAGE_SELECTOR = 'img[data-page-number]';

// An ID card shaped test image (640 x 400, ratio 1.6) with a big solid colour block we can look for.
const makeIdImage = (label: string, rgb: [number, number, number]) => {
  const canvas = createCanvas(640, 400);
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 640, 400);
  ctx.fillStyle = `rgb(${rgb.join(',')})`;
  ctx.fillRect(0, 0, 640, 400);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(30, 120, 160, 220);
  ctx.fillStyle = '#111111';
  ctx.font = 'bold 40px sans-serif';
  ctx.fillText(label, 220, 180);

  return canvas.toBuffer('image/jpeg', 90);
};

const BLUE: [number, number, number] = [30, 64, 175];
const GREEN: [number, number, number] = [22, 128, 61];

const fieldCenter = (
  canvasBox: { width: number; height: number },
  field: { positionX: unknown; positionY: unknown; width: unknown; height: unknown },
) => ({
  x: (Number(field.positionX) / 100) * canvasBox.width + ((Number(field.width) / 100) * canvasBox.width) / 2,
  y: (Number(field.positionY) / 100) * canvasBox.height + ((Number(field.height) / 100) * canvasBox.height) / 2,
});

/** Share of pixels in a screenshot close to the given colour (JPEG noise tolerant). */
const colourShare = (png: Buffer, rgb: [number, number, number]) => {
  const img = PNG.sync.read(png);
  let hits = 0;

  for (let i = 0; i < img.data.length; i += 4) {
    const dr = Math.abs(img.data[i] - rgb[0]);
    const dg = Math.abs(img.data[i + 1] - rgb[1]);
    const db = Math.abs(img.data[i + 2] - rgb[2]);

    if (dr < 40 && dg < 40 && db < 40) {
      hits++;
    }
  }

  return hits / (img.width * img.height);
};

const openSigningPage = async (page: Page, token: string) => {
  await page.goto(`/sign/${token}`);

  await expect(page.locator(PDF_PAGE_SELECTOR).first()).toBeVisible({ timeout: 30_000 });

  const canvas = page.locator('.konva-container canvas').first();
  await expect(canvas).toBeVisible({ timeout: 30_000 });

  // The fork asks the signer to adopt a signature on arrival; read first, use the side panel instead.
  const adopt = page.getByTestId('adopt-dialog');

  if (await adopt.isVisible({ timeout: 5_000 }).catch(() => false)) {
    await adopt.getByRole('button', { name: 'Read it first' }).click();
    await expect(adopt).not.toBeVisible();
  }

  return canvas;
};

const adoptTypedSignature = async (page: Page, text: string) => {
  await page.getByTestId('signature-pad-dialog-button').click();
  await page.getByRole('tab', { name: 'Type' }).click();
  await page.getByTestId('signature-pad-type-input').fill(text);
  await page.getByRole('button', { name: 'Next' }).click();
};

const clickField = async (
  page: Page,
  field: { positionX: unknown; positionY: unknown; width: unknown; height: unknown },
) => {
  const canvas = page.locator('.konva-container canvas').first();
  const canvasBox = await canvas.boundingBox();

  if (!canvasBox) {
    throw new Error('Canvas bounding box not found');
  }

  await canvas.click({ position: fieldCenter(canvasBox, field) });
};

const completeSigning = async (page: Page, token: string) => {
  await expect(page.getByText('0 Fields Remaining').first()).toBeVisible({ timeout: 15_000 });

  await page.getByRole('button', { name: 'Complete' }).click();
  await expect(page.getByRole('heading', { name: 'Are you sure?' })).toBeVisible();
  await page.getByRole('button', { name: 'Sign' }).click();

  await page.waitForURL(`/sign/${token}/complete`);
};

/** Images drawn on a PDF page, with their pixel sizes. */
const imagesOnPage = async (pdf: pdfjsLib.PDFDocumentProxy, pageNumber: number) => {
  const pdfPage = await pdf.getPage(pageNumber);
  const ops = await pdfPage.getOperatorList();
  const images: Array<{ width: number; height: number }> = [];

  for (let i = 0; i < ops.fnArray.length; i++) {
    if (ops.fnArray[i] !== pdfjsLib.OPS.paintImageXObject) {
      continue;
    }

    const name = ops.argsArray[i][0] as string;

    const obj = await new Promise<{ width: number; height: number } | null>((resolve) => {
      const getter = name.startsWith('g_') ? pdfPage.commonObjs : pdfPage.objs;

      try {
        getter.get(name, (data: { width: number; height: number } | null) => resolve(data));
      } catch {
        resolve(null);
      }
    });

    if (obj) {
      images.push({ width: obj.width, height: obj.height });
    }
  }

  return images;
};

/** Starts like a real PNG (correct magic bytes) but the rest is garbage. */
const brokenPngDataUrl = () =>
  `data:image/png;base64,${Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from('this is not really an image at all'),
  ]).toString('base64')}`;

const isIdShaped = (img: { width: number; height: number }) =>
  img.width >= 100 && Math.abs(img.width / img.height - 1.6) < 0.08;

test.describe.configure({ mode: 'serial', timeout: 180_000 });

test.describe('[ID_PHOTO] V2 envelope ID photo field', () => {
  test('upload, page, sealed PDF, certificate, audit, privacy', async ({ page, request, browser }) => {
    const signerA = { email: `pat.lane.${Date.now()}@example.test`, name: 'Pat Lane' };
    const signerB = { email: `sam.ford.${Date.now()}@example.test`, name: 'Sam Ford' };

    const idField = { positionX: 10, positionY: 30, width: 30, height: 12 };

    const { envelope, distributeResult } = await apiSeedPendingDocument(request, {
      recipients: [signerA, signerB],
      fieldsPerRecipient: [
        [
          { type: FieldType.SIGNATURE, page: 1, positionX: 10, positionY: 10, width: 20, height: 5 },
          { type: FieldType.ID_PHOTO, page: 1, ...idField, fieldMeta: { type: 'id_photo', label: 'ID photo' } },
        ],
        [
          { type: FieldType.SIGNATURE, page: 1, positionX: 50, positionY: 10, width: 20, height: 5 },
          { type: FieldType.ID_PHOTO, page: 1, positionX: 50, positionY: 30, width: 30, height: 12 },
        ],
      ],
    });

    const tokenA = distributeResult.recipients.find((r) => r.email === signerA.email)?.token;
    const tokenB = distributeResult.recipients.find((r) => r.email === signerB.email)?.token;

    if (!tokenA || !tokenB) {
      throw new Error('Recipient tokens not found');
    }

    const fieldsA = envelope.fields.filter((f) => f.recipientId === envelope.recipients[0].id);
    const sigFieldA = fieldsA.find((f) => f.type === FieldType.SIGNATURE);
    const idFieldA = fieldsA.find((f) => f.type === FieldType.ID_PHOTO);

    if (!sigFieldA || !idFieldA) {
      throw new Error('Fields not found');
    }

    // ID_PHOTO is required by default: signature + ID photo = 2 left.
    await openSigningPage(page, tokenA);
    await expect(page.getByText('2 Fields Remaining').first()).toBeVisible();

    // --- 1. Upload from the side panel (mockup 2c) ---
    const sidePanel = page.getByTestId('signer-form-id-photo');
    await expect(sidePanel).toBeVisible();
    await expect(sidePanel.getByRole('button', { name: 'Take photo' })).toBeVisible();
    await expect(sidePanel.getByRole('button', { name: 'Upload a photo' })).toBeVisible();
    await expect(sidePanel.getByTestId('id-photo-camera-input')).toHaveAttribute('capture', 'environment');

    await sidePanel.getByTestId('id-photo-upload-input').setInputFiles({
      name: 'my-id.jpg',
      mimeType: 'image/jpeg',
      buffer: makeIdImage('TEST ID A', BLUE),
    });

    await expect(sidePanel.getByTestId('id-photo-preview')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('1 Field Remaining').first()).toBeVisible({ timeout: 15_000 });

    const storedA = await prisma.field.findUniqueOrThrow({ where: { id: idFieldA.id } });
    expect(storedA.inserted).toBe(true);
    expect(storedA.customText.startsWith('data:image/jpeg;base64,')).toBe(true);
    expect(storedA.customText.length).toBeLessThanOrEqual(2_000_000);

    // --- 2. It shows on the page (the box is drawn with the photo's blue) ---
    await page.waitForTimeout(1_000);

    const canvas = page.locator('.konva-container canvas').first();
    const canvasBox = await canvas.boundingBox();

    if (!canvasBox) {
      throw new Error('Canvas bounding box not found');
    }

    const shot = await page.screenshot({
      clip: {
        x: canvasBox.x + (idField.positionX / 100) * canvasBox.width,
        y: canvasBox.y + (idField.positionY / 100) * canvasBox.height,
        width: (idField.width / 100) * canvasBox.width,
        height: (idField.height / 100) * canvasBox.height,
      },
    });

    expect(colourShare(shot, BLUE)).toBeGreaterThan(0.2);

    // Clicking the box opens the photo dialog (same two choices); closing it keeps the photo.
    await clickField(page, idFieldA);
    const dialog = page.getByTestId('id-photo-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId('id-photo-preview')).toBeVisible();
    await expect(dialog.getByTestId('id-photo-use')).toBeDisabled();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).not.toBeVisible();

    // A fake image (text called PNG) is refused by the server.
    const fakeRes = await request.post(`${WEBAPP_BASE_URL}/api/trpc/envelope.field.sign`, {
      headers: { 'content-type': 'application/json' },
      data: JSON.stringify({
        json: {
          token: tokenA,
          fieldId: idFieldA.id,
          fieldValue: {
            type: FieldType.ID_PHOTO,
            value: `data:image/png;base64,${Buffer.from('<svg onload=alert(1)>').toString('base64')}`,
          },
        },
      }),
    });
    expect(fakeRes.ok()).toBeFalsy();

    // A real PNG header followed by garbage passes a first-bytes check but is refused once fully decoded.
    const headerOnlyRes = await request.post(`${WEBAPP_BASE_URL}/api/trpc/envelope.field.sign`, {
      headers: { 'content-type': 'application/json' },
      data: JSON.stringify({
        json: {
          token: tokenA,
          fieldId: idFieldA.id,
          fieldValue: { type: FieldType.ID_PHOTO, value: brokenPngDataUrl() },
        },
      }),
    });
    expect(headerOnlyRes.ok()).toBeFalsy();
    expect(await headerOnlyRes.text()).toContain('ID photo could not be read');

    const stillA = await prisma.field.findUniqueOrThrow({ where: { id: idFieldA.id } });
    expect(stillA.customText).toBe(storedA.customText);

    // Sign and finish as A.
    await adoptTypedSignature(page, 'Pat Lane');
    await clickField(page, sigFieldA);
    await completeSigning(page, tokenA);

    // --- 3. Audit log: "[photo] sha256:<hex>", never the image ---
    const photoBytesA = Buffer.from(storedA.customText.split(',')[1], 'base64');
    const expectedHashA = createHash('sha256').update(photoBytesA).digest('hex');

    const auditLogs = await prisma.documentAuditLog.findMany({ where: { envelopeId: envelope.id } });
    const idPhotoLogs = auditLogs.filter(
      (log) =>
        log.type === 'DOCUMENT_FIELD_INSERTED' &&
        (log.data as { field?: { type?: string } })?.field?.type === FieldType.ID_PHOTO,
    );

    expect(idPhotoLogs.length).toBeGreaterThanOrEqual(1);
    expect((idPhotoLogs[0].data as { field: { data: string } }).field.data).toBe(`[photo] sha256:${expectedHashA}`);

    const photoSample = storedA.customText.split(',')[1].slice(100, 300);
    expect(JSON.stringify(auditLogs)).not.toContain(photoSample);

    // --- 4. Privacy: B never receives A's photo ---
    const forB = await getEnvelopeForRecipientSigning({ token: tokenB, userId: undefined, accessAuth: undefined });
    const aInB = forB.envelope.recipients.find((r) => r.email === signerA.email);
    const aIdInB = aInB?.fields.find((f) => f.type === FieldType.ID_PHOTO);

    expect(aIdInB?.inserted).toBe(true);
    expect(aIdInB?.customText).toBe('');
    expect(JSON.stringify(forB)).not.toContain(photoSample);

    const completedForB = await getCompletedFieldsForToken({ token: tokenB });
    expect(JSON.stringify(completedForB)).not.toContain(photoSample);

    const ownForB = await getFieldsForToken({ token: tokenB });
    expect(JSON.stringify(ownForB)).not.toContain(photoSample);

    // A still gets their own photo back.
    const forA = await getEnvelopeForRecipientSigning({ token: tokenA, userId: undefined, accessAuth: undefined });
    expect(JSON.stringify(forA)).toContain(photoSample);

    // B's signing page (server-rendered HTML + data) never contains it either.
    const contextB = await browser.newContext();
    const pageB = await contextB.newPage();
    const htmlRes = await pageB.request.get(`${WEBAPP_BASE_URL}/sign/${tokenB}`);
    expect(await htmlRes.text()).not.toContain(photoSample);

    // --- B adds their own photo by clicking the box (dialog path) and finishes ---
    const fieldsB = envelope.fields.filter((f) => f.recipientId === envelope.recipients[1].id);
    const sigFieldB = fieldsB.find((f) => f.type === FieldType.SIGNATURE);
    const idFieldB = fieldsB.find((f) => f.type === FieldType.ID_PHOTO);

    if (!sigFieldB || !idFieldB) {
      throw new Error('Fields not found');
    }

    await openSigningPage(pageB, tokenB);
    await clickField(pageB, idFieldB);

    const dialogB = pageB.getByTestId('id-photo-dialog');
    await expect(dialogB).toBeVisible();
    await dialogB.getByTestId('id-photo-upload-input').setInputFiles({
      name: 'id.jpg',
      mimeType: 'image/jpeg',
      buffer: makeIdImage('TEST ID B', GREEN),
    });
    await expect(dialogB.getByTestId('id-photo-preview')).toBeVisible({ timeout: 15_000 });
    await dialogB.getByTestId('id-photo-use').click();
    await expect(pageB.getByText('1 Field Remaining').first()).toBeVisible({ timeout: 15_000 });

    await adoptTypedSignature(pageB, 'Sam Ford');
    await clickField(pageB, sigFieldB);
    await completeSigning(pageB, tokenB);
    await contextB.close();

    // --- 5. Sealed PDF has both photos; the certificate has the thumbnails ---
    await expect(async () => {
      const dbEnvelope = await prisma.envelope.findUniqueOrThrow({ where: { id: envelope.id } });
      expect(dbEnvelope.status).toBe(DocumentStatus.COMPLETED);
    }).toPass({ timeout: 60_000 });

    const item = await prisma.envelopeItem.findFirstOrThrow({
      where: { envelopeId: envelope.id },
      include: { documentData: true },
    });

    const sealed = await getFileServerSide({ type: item.documentData.type, data: item.documentData.data });
    const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(sealed) }).promise;

    const page1Images = await imagesOnPage(pdf, 1);
    expect(page1Images.filter(isIdShaped).length).toBeGreaterThanOrEqual(2);

    const certificateImages: Array<{ width: number; height: number }> = [];

    for (let p = 2; p <= pdf.numPages; p++) {
      certificateImages.push(...(await imagesOnPage(pdf, p)));
    }

    expect(certificateImages.filter(isIdShaped).length).toBeGreaterThanOrEqual(2);
  });

  test('a broken photo that somehow got stored does not stop sealing', async ({ page, request }) => {
    const signer = { email: `jo.marsh.${Date.now()}@example.test`, name: 'Jo Marsh' };

    const { envelope, distributeResult } = await apiSeedPendingDocument(request, {
      recipients: [signer],
      fieldsPerRecipient: [
        [
          { type: FieldType.SIGNATURE, page: 1, positionX: 10, positionY: 10, width: 20, height: 5 },
          { type: FieldType.ID_PHOTO, page: 1, positionX: 10, positionY: 30, width: 30, height: 12 },
        ],
      ],
    });

    const token = distributeResult.recipients.find((r) => r.email === signer.email)?.token;
    const sigField = envelope.fields.find((f) => f.type === FieldType.SIGNATURE);
    const idField = envelope.fields.find((f) => f.type === FieldType.ID_PHOTO);

    if (!token || !sigField || !idField) {
      throw new Error('Seed data not found');
    }

    // Write a broken image straight into the database (the sign route would refuse it).
    await prisma.field.update({
      where: { id: idField.id },
      data: { inserted: true, customText: brokenPngDataUrl() },
    });

    // The page must still work with a broken photo on it: no page error, and the signature box fills on one click.
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await openSigningPage(page, token);
    await adoptTypedSignature(page, 'Jo Marsh');

    await clickField(page, sigField);
    await expect(page.getByText('0 Fields Remaining').first()).toBeVisible({ timeout: 10_000 });
    expect(pageErrors).toEqual([]);

    await completeSigning(page, token);

    await expect(async () => {
      const dbEnvelope = await prisma.envelope.findUniqueOrThrow({ where: { id: envelope.id } });
      expect(dbEnvelope.status).toBe(DocumentStatus.COMPLETED);
    }).toPass({ timeout: 60_000 });

    const item = await prisma.envelopeItem.findFirstOrThrow({
      where: { envelopeId: envelope.id },
      include: { documentData: true },
    });

    const sealed = await getFileServerSide({ type: item.documentData.type, data: item.documentData.data });
    const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(sealed) }).promise;

    const allText: string[] = [];

    for (let p = 1; p <= pdf.numPages; p++) {
      const content = await (await pdf.getPage(p)).getTextContent();
      // pdfjs splits the certificate text into letters, so compare without spaces
      allText.push(
        content.items
          .map((i) => ('str' in i ? i.str : ''))
          .join('')
          .replace(/\s+/g, ''),
      );
    }

    // The box on page 1 and the certificate both say the photo could not be shown.
    expect(allText[0]).toContain('[photocouldnotbeshown]');
    expect(allText.slice(1).join('')).toContain('[photocouldnotbeshown]');
  });

  test('API v1 rejects ID_PHOTO fields with 400', async ({ request }) => {
    const { envelope, token } = await apiSeedDraftDocument(request, {
      recipients: [{ email: `alex.reed.${Date.now()}@example.test`, name: 'Alex Reed' }],
    });

    const documentId = mapSecondaryIdToDocumentId(envelope.secondaryId);

    await expectV1Rejects(request, token, documentId, envelope.recipients[0].id);

    const fields = await prisma.field.findMany({ where: { envelopeId: envelope.id, type: FieldType.ID_PHOTO } });
    expect(fields).toHaveLength(0);
  });
});

const expectV1Rejects = async (request: APIRequestContext, token: string, documentId: number, recipientId: number) => {
  const single = await request.post(`${WEBAPP_BASE_URL}/api/v1/documents/${documentId}/fields`, {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    data: {
      recipientId,
      type: 'ID_PHOTO',
      pageNumber: 1,
      pageX: 10,
      pageY: 10,
      pageWidth: 20,
      pageHeight: 10,
    },
  });

  expect(single.status()).toBe(400);
  expect((await single.json()).message).toContain('API v2');

  const many = await request.post(`${WEBAPP_BASE_URL}/api/v1/documents/${documentId}/fields`, {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    data: [
      { recipientId, type: 'SIGNATURE', pageNumber: 1, pageX: 10, pageY: 30, pageWidth: 20, pageHeight: 5 },
      { recipientId, type: 'ID_PHOTO', pageNumber: 1, pageX: 10, pageY: 10, pageWidth: 20, pageHeight: 10 },
    ],
  });

  expect(many.status()).toBe(400);
};
