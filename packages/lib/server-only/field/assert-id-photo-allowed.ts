import { FieldType } from '@prisma/client';

import { AppError, AppErrorCode } from '../../errors/app-error';

export const ID_PHOTO_V2_ONLY_MESSAGE = 'ID_PHOTO fields are only supported on v2 envelopes';

/**
 * (#285) ID photo fields only work on v2 envelopes (the v1 signing page and sealing path do not support them).
 * Throws a 400 when any of the given fields is an ID_PHOTO and the envelope is not v2.
 */
export const assertIdPhotoAllowed = (
  internalVersion: number,
  fields: Array<{ type?: FieldType | string | null }>,
): void => {
  if (internalVersion === 2) {
    return;
  }

  if (fields.some((field) => field.type === FieldType.ID_PHOTO)) {
    throw new AppError(AppErrorCode.INVALID_BODY, {
      message: ID_PHOTO_V2_ONLY_MESSAGE,
    });
  }
};
