import { prisma } from '@documenso/prisma';
import { seedPendingDocumentWithFullFields } from '@documenso/prisma/seed/documents';
import { seedUser, unseedUser } from '@documenso/prisma/seed/users';
import { FieldType, RecipientRole } from '@prisma/client';
import { nanoid } from 'nanoid';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { getEnvelopeForRecipientSigning } from '../envelope/get-envelope-for-recipient-signing';
import { getRecipientsForAssistant } from '../recipient/get-recipients-for-assistant';
import { getCompletedFieldsForToken } from './get-completed-fields-for-token';
import { getFieldsForToken } from './get-fields-for-token';
import { setFieldsForDocument } from './set-fields-for-document';

/**
 * (#285) Server-side privacy checks for the ID photo field, run against a real (lab/test) database.
 * Skipped when no database is configured.
 */
const hasDatabase = Boolean(process.env.NEXT_PRIVATE_DATABASE_URL);

describe.skipIf(!hasDatabase)('ID photo privacy (server)', () => {
  let ownerId = 0;
  let teamId = 0;
  let envelopeId = '';
  let tokenA = '';
  let tokenB = '';
  let tokenAssistant = '';
  let recipientAId = 0;
  let photoA = '';

  beforeAll(async () => {
    const run = nanoid(6).toLowerCase();
    const { user, team } = await seedUser({ name: 'Morgan Vale', email: `morgan.vale.${run}@example.test` });

    ownerId = user.id;
    teamId = team.id;

    const { document, recipients } = await seedPendingDocumentWithFullFields({
      owner: user,
      teamId: team.id,
      recipients: [`pat.lane.${run}@example.test`, `sam.ford.${run}@example.test`, `alex.reed.${run}@example.test`],
      recipientsCreateOptions: [
        { signingOrder: 2 },
        { signingOrder: 3 },
        { signingOrder: 1, role: RecipientRole.ASSISTANT },
      ],
      fields: [FieldType.ID_PHOTO, FieldType.TEXT],
      updateDocumentOptions: { internalVersion: 2 },
    });

    envelopeId = document.id;

    const byEmail = (prefix: string) => recipients.find((r) => r.email.startsWith(prefix))!;
    const a = byEmail('pat.lane');

    tokenA = a.token;
    tokenB = byEmail('sam.ford').token;
    tokenAssistant = byEmail('alex.reed').token;
    recipientAId = a.id;

    const jpeg = await sharp({ create: { width: 64, height: 40, channels: 3, background: { r: 200, g: 40, b: 40 } } })
      .jpeg()
      .toBuffer();

    photoA = `data:image/jpeg;base64,${jpeg.toString('base64')}`;

    await prisma.field.updateMany({
      where: { envelopeId, recipientId: a.id, type: FieldType.ID_PHOTO },
      data: { inserted: true, customText: photoA },
    });
  });

  afterAll(async () => {
    if (ownerId) {
      await prisma.envelope.deleteMany({ where: { id: envelopeId } });
      await unseedUser(ownerId);
    }
  });

  const photoOf = <T extends { type: string; recipientId: number | null; customText: string }>(fields: T[]) =>
    fields.find((field) => field.type === FieldType.ID_PHOTO && field.recipientId === recipientAId);

  it('getEnvelopeForRecipientSigning gives the signer their own photo but strips it for another signer', async () => {
    const asA = await getEnvelopeForRecipientSigning({ token: tokenA });
    const asB = await getEnvelopeForRecipientSigning({ token: tokenB });

    expect(photoOf(asA.envelope.recipients.flatMap((r) => r.fields))?.customText).toBe(photoA);

    const seenByB = photoOf(asB.envelope.recipients.flatMap((r) => r.fields));

    expect(seenByB?.inserted).toBe(true);
    expect(seenByB?.customText).toBe('');
    expect(JSON.stringify(asB)).not.toContain(photoA.slice(30, 90));
  });

  it("getFieldsForToken: the assistant never gets another signer's ID photo", async () => {
    const fields = await getFieldsForToken({ token: tokenAssistant });

    expect(photoOf(fields)).toBeUndefined();
    expect(JSON.stringify(fields)).not.toContain(photoA.slice(30, 90));

    // and a signer only gets their own fields
    expect(photoOf(await getFieldsForToken({ token: tokenA }))?.customText).toBe(photoA);
    expect(photoOf(await getFieldsForToken({ token: tokenB }))).toBeUndefined();
  });

  it("getCompletedFieldsForToken strips another signer's photo", async () => {
    const fields = await getCompletedFieldsForToken({ token: tokenB });

    expect(photoOf(fields)?.customText ?? '').toBe('');
    expect(JSON.stringify(fields)).not.toContain(photoA.slice(30, 90));
  });

  it("getRecipientsForAssistant strips another signer's photo", async () => {
    const recipients = await getRecipientsForAssistant({ token: tokenAssistant });
    const fields = recipients.flatMap((r) => r.fields);

    expect(photoOf(fields)?.customText ?? '').toBe('');
    expect(JSON.stringify(recipients)).not.toContain(photoA.slice(30, 90));
  });

  it('setFieldsForDocument refuses an ID photo on a v1 envelope', async () => {
    await prisma.envelope.update({ where: { id: envelopeId }, data: { internalVersion: 1 } });

    try {
      const item = await prisma.envelopeItem.findFirstOrThrow({ where: { envelopeId } });

      await expect(
        setFieldsForDocument({
          userId: ownerId,
          teamId,
          id: { type: 'envelopeId', id: envelopeId },
          fields: [
            {
              type: FieldType.ID_PHOTO,
              recipientId: recipientAId,
              envelopeItemId: item.id,
              pageNumber: 1,
              pageX: 10,
              pageY: 10,
              pageWidth: 20,
              pageHeight: 10,
            },
          ],
          requestMetadata: { requestMetadata: {}, source: 'app', auth: 'session' },
        }),
      ).rejects.toThrow('ID_PHOTO fields are only supported on v2 envelopes');
    } finally {
      await prisma.envelope.update({ where: { id: envelopeId }, data: { internalVersion: 2 } });
    }
  });
});
