import { AppError, AppErrorCode } from '@documenso/lib/errors/app-error';
import { ID_PHOTO_MAX_DIMENSION, ID_PHOTO_MAX_LENGTH, validateIdPhotoValue } from '@documenso/lib/utils/id-photo';

/**
 * (#285) ID photo field: the signer takes a photo of their ID (phone camera) or picks a file (computer). The photo is
 * scaled down in a canvas to at most ~1200 px on the long side and sent as a JPEG data URL. The server checks the size
 * cap and the real image type again.
 */

type DecodedImage = { source: CanvasImageSource; width: number; height: number; close: () => void };

const decodeImage = async (file: Blob): Promise<DecodedImage> => {
  // createImageBitmap honours the EXIF rotation of phone photos.
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });

      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
    } catch {
      // fall through to <img>
    }
  }

  const url = URL.createObjectURL(file);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Could not read the photo'));
      image.src = url;
    });

    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => undefined };
  } finally {
    URL.revokeObjectURL(url);
  }
};

const drawScaled = (image: DecodedImage, maxDimension: number, quality: number) => {
  const ratio = Math.min(1, maxDimension / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * ratio));
  const height = Math.max(1, Math.round(image.height * ratio));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');

  if (!ctx) {
    throw new Error('Canvas is not available');
  }

  // White behind transparent PNGs (JPEG has no transparency).
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(image.source, 0, 0, width, height);

  return canvas.toDataURL('image/jpeg', quality);
};

/**
 * Turn a picked file into the value sent to the server: a JPEG data URL, longest side <= 1200 px, under the cap.
 */
export const readIdPhotoFile = async (file: File): Promise<string> => {
  if (!file.type.startsWith('image/') && file.type !== '') {
    throw new AppError(AppErrorCode.INVALID_BODY, { message: 'Please choose a photo (JPG or PNG).' });
  }

  let image: DecodedImage;

  try {
    image = await decodeImage(file);
  } catch {
    throw new AppError(AppErrorCode.INVALID_BODY, {
      message: 'We could not read that photo. Please try again with a JPG or PNG.',
    });
  }

  try {
    const attempts: Array<[number, number]> = [
      [ID_PHOTO_MAX_DIMENSION, 0.85],
      [ID_PHOTO_MAX_DIMENSION, 0.7],
      [1000, 0.6],
      [800, 0.5],
    ];

    for (const [maxDimension, quality] of attempts) {
      const dataUrl = drawScaled(image, maxDimension, quality);

      if (dataUrl.length <= ID_PHOTO_MAX_LENGTH && validateIdPhotoValue(dataUrl).ok) {
        return dataUrl;
      }
    }
  } finally {
    image.close();
  }

  throw new AppError(AppErrorCode.INVALID_BODY, { message: 'That photo is too large. Please try another one.' });
};
