import type { PDFDocument, PDFImage } from '@cantoo/pdf-lib';

/**
 * (#285) Embed a PNG or JPEG data URL into a pdf-lib document. Returns null (instead of throwing) when there is no
 * image or it cannot be decoded, so one broken image never stops a document from being sealed.
 */
export const embedImageOrNull = async (
  pdf: PDFDocument,
  imageData: string | null | undefined,
): Promise<PDFImage | null> => {
  if (!imageData) {
    return null;
  }

  try {
    return imageData.startsWith('data:image/jpeg') ? await pdf.embedJpg(imageData) : await pdf.embedPng(imageData);
  } catch {
    return null;
  }
};
