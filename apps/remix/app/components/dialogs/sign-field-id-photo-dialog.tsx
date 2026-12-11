import { Button } from '@documenso/ui/primitives/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@documenso/ui/primitives/dialog';
import { Trans } from '@lingui/react/macro';
import { useState } from 'react';
import { createCallable } from 'react-call';

import { IdPhotoCapture } from '~/components/general/envelope-signing/id-photo-capture';

export type SignFieldIdPhotoDialogProps = {
  /** the box label set by the sender, e.g. "ID photo" */
  label?: string;
  /** the photo to start from: the one in this box, or one they added to another box */
  value?: string | null;
  /** true when `value` is already in this box (then only a new photo can be used) */
  inBox?: boolean;
};

/**
 * (#285) Opened from an ID photo box on the page. Resolves with the new photo (JPEG data URL), or null when closed.
 */
export const SignFieldIdPhotoDialog = createCallable<SignFieldIdPhotoDialogProps, string | null>(
  ({ call, label, value, inBox }) => {
    const [photo, setPhoto] = useState<string | null>(value ?? null);

    const canUse = Boolean(photo) && (!inBox || photo !== value);

    return (
      <Dialog open={true} onOpenChange={(open) => (!open ? call.end(null) : null)}>
        <DialogContent position="center" data-testid="id-photo-dialog">
          <DialogHeader>
            <DialogTitle>{label || <Trans>ID photo</Trans>}</DialogTitle>
            <DialogDescription>
              <Trans>Add a clear photo of the front of your photo ID. It is added to this document.</Trans>
            </DialogDescription>
          </DialogHeader>

          <IdPhotoCapture value={photo} onPhoto={(dataUrl) => setPhoto(dataUrl)} />

          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => call.end(null)}>
              <Trans>Cancel</Trans>
            </Button>
            <Button type="button" data-testid="id-photo-use" disabled={!canUse} onClick={() => call.end(photo)}>
              <Trans>Use this photo</Trans>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  },
);
