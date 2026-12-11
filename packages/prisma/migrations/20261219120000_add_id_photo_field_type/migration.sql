-- #285: ID photo field (signer takes or uploads a photo of their ID; stored as a PNG/JPEG data URL in Field.customText).
ALTER TYPE "FieldType" ADD VALUE IF NOT EXISTS 'ID_PHOTO';
