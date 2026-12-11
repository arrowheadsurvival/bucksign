import { prisma } from '@documenso/prisma';
import { EnvelopeType, SigningStatus } from '@prisma/client';

import { stripOtherRecipientsIdPhotos } from '../../utils/id-photo';

export type GetCompletedFieldsForTokenOptions = {
  token: string;
};

// Note: You many need to filter this on a per envelope item ID basis.
export const getCompletedFieldsForToken = async ({ token }: GetCompletedFieldsForTokenOptions) => {
  const viewer = token ? await prisma.recipient.findFirst({ where: { token }, select: { id: true } }) : null;

  const fields = await prisma.field.findMany({
    where: {
      envelope: {
        type: EnvelopeType.DOCUMENT,
        recipients: {
          some: {
            token,
          },
        },
      },
      recipient: {
        signingStatus: SigningStatus.SIGNED,
      },
      inserted: true,
    },
    include: {
      signature: true,
      recipient: {
        select: {
          name: true,
          email: true,
          signingStatus: true,
        },
      },
    },
  });

  // (#285) other signers' ID photos are never sent to this recipient
  return stripOtherRecipientsIdPhotos(fields, viewer?.id ?? null);
};
