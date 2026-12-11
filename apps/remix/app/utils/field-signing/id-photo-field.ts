import { AppError, AppErrorCode } from '@documenso/lib/errors/app-error';
import type { TFieldIdPhoto } from '@documenso/lib/types/field';
import type { TSignEnvelopeFieldValue } from '@documenso/trpc/server/envelope-router/sign-envelope-field.types';
import { FieldType } from '@prisma/client';

import { SignFieldIdPhotoDialog } from '~/components/dialogs/sign-field-id-photo-dialog';

/**
 * (#285) A click on an ID photo box opens the photo dialog (see id-photo-file.ts for how the photo is read).
 */

type HandleIdPhotoFieldClickOptions = {
  field: TFieldIdPhoto;
  /** the photo this signer already added to another ID photo box, if any */
  current?: string | null;
};

/**
 * A click on an ID photo box opens the "Take photo / Upload a photo" dialog. Returns null when the signer closes it.
 */
export const handleIdPhotoFieldClick = async (
  options: HandleIdPhotoFieldClickOptions,
): Promise<Extract<TSignEnvelopeFieldValue, { type: typeof FieldType.ID_PHOTO }> | null> => {
  const { field, current } = options;

  if (field.type !== FieldType.ID_PHOTO) {
    throw new AppError(AppErrorCode.INVALID_REQUEST, {
      message: 'Invalid field type',
    });
  }

  const value = await SignFieldIdPhotoDialog.call({
    label: field.fieldMeta?.label || undefined,
    value: field.inserted && field.customText ? field.customText : (current ?? null),
    inBox: Boolean(field.inserted && field.customText),
  });

  return value ? { type: FieldType.ID_PHOTO, value } : null;
};
