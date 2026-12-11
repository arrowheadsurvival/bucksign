import { AppError } from '@documenso/lib/errors/app-error';
import { cn } from '@documenso/ui/lib/utils';
import { Button } from '@documenso/ui/primitives/button';
import { Trans } from '@lingui/react/macro';
import { CameraIcon, Loader2Icon, UploadIcon } from 'lucide-react';
import { useRef, useState } from 'react';

import { readIdPhotoFile } from '~/utils/field-signing/id-photo-file';

export type IdPhotoCaptureProps = {
  /** the photo already added (data URL), shown as a preview */
  value?: string | null;
  /** called with the scaled-down JPEG data URL */
  onPhoto: (dataUrl: string) => void | Promise<void>;
  disabled?: boolean;
  className?: string;
};

/**
 * (#285) "Take photo" opens the camera on a phone (capture=environment); "Upload a photo" opens the file picker.
 * On a computer both open the file picker. The photo is scaled down before it leaves the device.
 */
export const IdPhotoCapture = ({ value, onPhoto, disabled, className }: IdPhotoCaptureProps) => {
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);

  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const file = input.files?.[0];

    // Let the same file be picked again later.
    input.value = '';

    if (!file) {
      return;
    }

    setError(null);
    setIsBusy(true);

    try {
      const dataUrl = await readIdPhotoFile(file);

      await onPhoto(dataUrl);
    } catch (err) {
      const message =
        err instanceof AppError && err.message ? err.message : 'We could not add that photo. Please try again.';

      setError(message);
    } finally {
      setIsBusy(false);
    }
  };

  const isDisabled = disabled || isBusy;

  return (
    <div
      className={cn('relative block w-full select-none rounded-lg border bg-background p-3.5', className)}
      data-testid="id-photo-capture"
    >
      <div className="flex flex-col items-stretch gap-2">
        {value && (
          <img
            src={value}
            alt="Your ID"
            data-testid="id-photo-preview"
            className="mb-1 max-h-40 w-full rounded-md border object-contain"
          />
        )}

        <Button
          type="button"
          className="w-full"
          disabled={isDisabled}
          onClick={() => cameraInputRef.current?.click()}
          data-testid="id-photo-take"
        >
          {isBusy ? <Loader2Icon className="mr-2 h-4 w-4 animate-spin" /> : <CameraIcon className="mr-2 h-4 w-4" />}
          {value ? <Trans>Retake photo</Trans> : <Trans>Take photo</Trans>}
        </Button>

        <Button
          type="button"
          variant="outline"
          className="w-full"
          disabled={isDisabled}
          onClick={() => uploadInputRef.current?.click()}
          data-testid="id-photo-upload"
        >
          <UploadIcon className="mr-2 h-4 w-4" />
          {value ? <Trans>Upload a different photo</Trans> : <Trans>Upload a photo</Trans>}
        </Button>

        <p className="m-0 text-muted-foreground text-xs">
          <Trans>Front of your photo ID. On a phone this opens the camera; on a computer you pick a file.</Trans>
        </p>

        {error && (
          <p className="m-0 text-destructive text-xs" role="alert" data-testid="id-photo-error">
            {error}
          </p>
        )}
      </div>

      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        tabIndex={-1}
        data-testid="id-photo-camera-input"
        onChange={(e) => void onFileChange(e)}
      />

      <input
        ref={uploadInputRef}
        type="file"
        accept="image/png,image/jpeg,image/*"
        className="hidden"
        tabIndex={-1}
        data-testid="id-photo-upload-input"
        onChange={(e) => void onFileChange(e)}
      />
    </div>
  );
};
