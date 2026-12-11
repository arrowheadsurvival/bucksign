import { extractInitials } from '@documenso/lib/utils/recipient-formatter';
import { isSignatureFieldType } from '@documenso/prisma/guards/is-signature-field';
import { Input } from '@documenso/ui/primitives/input';
import { Label } from '@documenso/ui/primitives/label';
import { RadioGroup, RadioGroupItem } from '@documenso/ui/primitives/radio-group';
import { SignaturePadDialog } from '@documenso/ui/primitives/signature-pad/signature-pad-dialog';
import { useToast } from '@documenso/ui/primitives/use-toast';
import { Plural, Trans } from '@lingui/react/macro';
import { FieldType, RecipientRole } from '@prisma/client';
import { useMemo } from 'react';

import { useEmbedSigningContext } from '~/components/embed/embed-signing-context';

import { useRequiredEnvelopeSigningContext } from '../document-signing/envelope-signing-provider';
import { IdPhotoCapture } from './id-photo-capture';

export default function EnvelopeSignerForm() {
  const {
    fullName,
    signature,
    setFullName,
    setSignature,
    initials,
    setInitials,
    envelope,
    recipientFields,
    recipient,
    assistantFields,
    assistantRecipients,
    selectedAssistantRecipient,
    setSelectedAssistantRecipientId,
    signField,
  } = useRequiredEnvelopeSigningContext();

  const { toast } = useToast();

  const { isNameLocked, isEmailLocked } = useEmbedSigningContext() || {};

  const hasSignatureField = useMemo(() => {
    return recipientFields.some((field) => isSignatureFieldType(field.type));
  }, [recipientFields]);

  const hasInitialsField = useMemo(() => {
    return recipientFields.some((field) => field.type === FieldType.INITIALS);
  }, [recipientFields]);

  // (#285) the ID photo boxes of this signer; the photo added here goes into every one of them
  const idPhotoFields = useMemo(() => {
    return recipientFields.filter((field) => field.type === FieldType.ID_PHOTO && !field.fieldMeta?.readOnly);
  }, [recipientFields]);

  const idPhoto = useMemo(() => {
    return (
      idPhotoFields.find((field) => field.inserted && field.customText?.startsWith('data:image/'))?.customText ?? null
    );
  }, [idPhotoFields]);

  const idPhotoLabel = useMemo(() => {
    const meta = idPhotoFields[0]?.fieldMeta as { label?: string } | null | undefined;

    return meta?.label || null;
  }, [idPhotoFields]);

  const onIdPhoto = async (dataUrl: string) => {
    try {
      for (const field of idPhotoFields) {
        await signField(field.id, { type: FieldType.ID_PHOTO, value: dataUrl });
      }
    } catch (err) {
      console.error(err);

      toast({
        title: 'ID photo not saved',
        description: 'Please try again.',
        variant: 'destructive',
      });
    }
  };

  const isSubmitting = false;

  if (recipient.role === RecipientRole.VIEWER) {
    return null;
  }

  if (recipient.role === RecipientRole.ASSISTANT) {
    return (
      <fieldset className="embed--DocumentWidgetForm rounded-2xl border-border sm:border sm:p-3 dark:bg-background">
        <RadioGroup
          className="gap-0 space-y-2 shadow-none sm:space-y-3"
          value={selectedAssistantRecipient?.id?.toString()}
          onValueChange={(value) => {
            setSelectedAssistantRecipientId(Number(value));
          }}
        >
          {assistantRecipients
            .filter((r) => r.fields.length > 0)
            .map((r) => (
              <div key={r.id} className="relative flex flex-col gap-4 rounded-lg border border-border bg-widget p-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <RadioGroupItem
                      id={r.id.toString()}
                      value={r.id.toString()}
                      className="after:absolute after:inset-0"
                    />

                    <div className="grid grow gap-1">
                      <Label className="inline-flex items-start" htmlFor={r.id.toString()}>
                        {r.name}

                        {r.id === recipient.id && (
                          <span className="ml-2 text-muted-foreground">
                            <Trans>(You)</Trans>
                          </span>
                        )}
                      </Label>
                      <p className="text-muted-foreground text-xs">{r.email}</p>
                    </div>
                  </div>
                  <div className="text-muted-foreground text-xs leading-[inherit]">
                    <Plural
                      value={assistantFields.filter((field) => field.recipientId === r.id).length}
                      one="# field"
                      other="# fields"
                    />
                  </div>
                </div>
              </div>
            ))}
        </RadioGroup>
      </fieldset>
    );
  }

  return (
    <fieldset disabled={isSubmitting} className="flex flex-1 flex-col gap-4">
      <div className="flex flex-1 flex-col gap-y-4">
        <div>
          <Label htmlFor="full-name">
            <Trans>Full Name</Trans>
          </Label>

          <Input
            type="text"
            id="full-name"
            className="mt-2 bg-background"
            value={fullName}
            disabled={isNameLocked}
            onChange={(e) => !isNameLocked && setFullName(e.target.value.trimStart())}
          />
        </div>

        {hasSignatureField && (
          <div>
            <Label htmlFor="Signature">
              <Trans>Signature</Trans>
            </Label>

            <SignaturePadDialog
              className="mt-2"
              disabled={isSubmitting}
              fullName={fullName}
              value={signature ?? ''}
              onChange={(v) => setSignature(v ?? '')}
              typedSignatureEnabled={envelope.documentMeta.typedSignatureEnabled}
              uploadSignatureEnabled={envelope.documentMeta.uploadSignatureEnabled}
              drawSignatureEnabled={envelope.documentMeta.drawSignatureEnabled}
            />
          </div>
        )}

        {/* (10-10) initials are adopted once, like the signature — drawn, typed or uploaded — and fill every initials box */}
        {hasInitialsField && (
          <div>
            <Label htmlFor="Initials">Initials</Label>

            <SignaturePadDialog
              className="mt-2"
              disabled={isSubmitting}
              fullName={fullName ? extractInitials(fullName) : ''}
              value={initials ?? ''}
              onChange={(v) => setInitials(v || null)}
              kind="initials"
              typedSignatureEnabled={envelope.documentMeta.typedSignatureEnabled}
              uploadSignatureEnabled={envelope.documentMeta.uploadSignatureEnabled}
              drawSignatureEnabled={envelope.documentMeta.drawSignatureEnabled}
            />
          </div>
        )}

        {/* (#285) ID photo: take a photo (phone camera) or upload one; it fills this signer's ID photo boxes */}
        {idPhotoFields.length > 0 && (
          <div data-testid="signer-form-id-photo">
            <Label htmlFor="idphoto">{idPhotoLabel || <Trans>ID photo</Trans>}</Label>

            <IdPhotoCapture className="mt-2" value={idPhoto} onPhoto={onIdPhoto} disabled={isSubmitting} />
          </div>
        )}
      </div>
    </fieldset>
  );
}
