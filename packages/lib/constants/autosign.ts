import { FieldType } from '@prisma/client';

// (#285) ID_PHOTO is never auto-signed: the person must add their own photo.
export const AUTO_SIGNABLE_FIELD_TYPES: FieldType[] = [
  FieldType.NAME,
  FieldType.INITIALS,
  FieldType.EMAIL,
  FieldType.DATE,
];
