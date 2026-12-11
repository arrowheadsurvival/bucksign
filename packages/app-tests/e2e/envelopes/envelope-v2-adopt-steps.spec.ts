/**
 * Signing page features of curtis/bucksign-fields that ship with #285: adopt steps (signature, initials, review),
 * "Initial all" on the first initials box, and Start over (which now also clears the ID photo).
 *
 * Lab only: fake people, @example.test addresses.
 */
import { prisma } from '@documenso/prisma';
import { createCanvas } from '@napi-rs/canvas';
import { expect, type Page, test } from '@playwright/test';
import { FieldType } from '@prisma/client';

import { apiSeedPendingDocument } from '../fixtures/api-seeds';

const PDF_PAGE_SELECTOR = 'img[data-page-number]';

const clickField = async (
  page: Page,
  field: { positionX: unknown; positionY: unknown; width: unknown; height: unknown },
) => {
  const canvas = page.locator('.konva-container canvas').first();
  const box = await canvas.boundingBox();

  if (!box) {
    throw new Error('Canvas bounding box not found');
  }

  await canvas.click({
    position: {
      x: (Number(field.positionX) / 100) * box.width + ((Number(field.width) / 100) * box.width) / 2,
      y: (Number(field.positionY) / 100) * box.height + ((Number(field.height) / 100) * box.height) / 2,
    },
  });
};

const testImage = () => {
  const canvas = createCanvas(320, 200);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgb(30,64,175)';
  ctx.fillRect(0, 0, 320, 200);

  return canvas.toBuffer('image/jpeg', 90);
};

test.describe.configure({ timeout: 120_000 });

test('[SIGNING] adopt steps, initial all, then start over clears every box incl. the ID photo', async ({
  page,
  request,
}) => {
  const signer = { email: `jo.hale.${Date.now()}@example.test`, name: 'Jo Hale' };

  const { envelope, distributeResult } = await apiSeedPendingDocument(request, {
    recipients: [signer],
    fieldsPerRecipient: [
      [
        { type: FieldType.SIGNATURE, page: 1, positionX: 10, positionY: 10, width: 20, height: 5 },
        { type: FieldType.INITIALS, page: 1, positionX: 10, positionY: 20, width: 8, height: 4 },
        { type: FieldType.INITIALS, page: 1, positionX: 30, positionY: 20, width: 8, height: 4 },
        { type: FieldType.INITIALS, page: 1, positionX: 50, positionY: 20, width: 8, height: 4 },
        { type: FieldType.ID_PHOTO, page: 1, positionX: 10, positionY: 40, width: 25, height: 10 },
      ],
    ],
  });

  const token = distributeResult.recipients[0].token;
  const fields = envelope.fields;
  const sigField = fields.find((f) => f.type === FieldType.SIGNATURE);
  const initials = fields.filter((f) => f.type === FieldType.INITIALS);

  if (!sigField || initials.length !== 3) {
    throw new Error('Fields not found');
  }

  await page.goto(`/sign/${token}`);
  await expect(page.locator(PDF_PAGE_SELECTOR).first()).toBeVisible({ timeout: 30_000 });

  // --- Adopt: signature, initials, review ---
  const adopt = page.getByTestId('adopt-dialog');
  await expect(adopt).toBeVisible({ timeout: 15_000 });
  await expect(adopt.getByTestId('adopt-step')).toHaveText('Step 1 of 3');

  await adopt.getByRole('tab', { name: 'Type' }).click();
  await adopt.getByTestId('signature-pad-type-input').fill('Jo Hale');
  await adopt.getByTestId('adopt-next').click();

  await expect(adopt.getByTestId('adopt-step')).toHaveText('Step 2 of 3');
  await adopt.getByRole('tab', { name: 'Type' }).click();
  await adopt.getByTestId('signature-pad-type-input').fill('JH');
  await adopt.getByTestId('adopt-next').click();

  await expect(adopt.getByTestId('adopt-step')).toHaveText('Step 3 of 3');
  await expect(adopt.getByTestId('adopt-change-signature')).toBeVisible();
  await expect(adopt.getByTestId('adopt-change-initials')).toBeVisible();
  await adopt.getByTestId('adopt-save').click();
  await expect(adopt).not.toBeVisible();

  // --- Initial all: asked on the first initials box ---
  await clickField(page, initials[0]);
  const initialAll = page.getByTestId('initial-all-dialog');
  await expect(initialAll).toBeVisible();
  await initialAll.getByTestId('initial-all-yes').click();

  await expect(async () => {
    const filled = await prisma.field.count({
      where: { envelopeId: envelope.id, type: FieldType.INITIALS, inserted: true },
    });
    expect(filled).toBe(3);
  }).toPass({ timeout: 15_000 });

  // The certificate/audit marks them as filled at once.
  const bulkLogs = await prisma.documentAuditLog.findMany({
    where: { envelopeId: envelope.id, type: 'DOCUMENT_FIELD_INSERTED' },
  });
  expect(bulkLogs.filter((l) => (l.data as { bulkInitials?: boolean }).bulkInitials).length).toBe(3);

  // Signature box fills from the adopted signature in one click.
  await clickField(page, sigField);
  await expect(async () => {
    const f = await prisma.field.findUniqueOrThrow({ where: { id: sigField.id } });
    expect(f.inserted).toBe(true);
  }).toPass({ timeout: 15_000 });

  // ID photo from the side panel.
  await page
    .getByTestId('signer-form-id-photo')
    .getByTestId('id-photo-upload-input')
    .setInputFiles({ name: 'id.jpg', mimeType: 'image/jpeg', buffer: testImage() });

  await expect(page.getByText('0 Fields Remaining').first()).toBeVisible({ timeout: 15_000 });

  // --- Start over: every box this signer filled is emptied, adopt steps open again ---
  await page.getByTestId('start-over').first().click();
  await expect(page.getByTestId('start-over-dialog')).toBeVisible();
  await page.getByTestId('start-over-yes').click();

  await expect(async () => {
    const filled = await prisma.field.findMany({
      where: { envelopeId: envelope.id, inserted: true },
    });
    expect(filled.map((f) => f.type)).toEqual([]);
  }).toPass({ timeout: 20_000 });

  const idPhoto = await prisma.field.findFirstOrThrow({ where: { envelopeId: envelope.id, type: FieldType.ID_PHOTO } });
  expect(idPhoto.customText).toBe('');

  await expect(page.getByTestId('adopt-dialog')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('adopt-step')).toHaveText('Step 1 of 3');
});
