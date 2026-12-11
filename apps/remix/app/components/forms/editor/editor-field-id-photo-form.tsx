import { type TIdPhotoFieldMeta as IdPhotoFieldMeta, ZIdPhotoFieldMeta } from '@documenso/lib/types/field-meta';
import { Form } from '@documenso/ui/primitives/form/form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Trans } from '@lingui/react/macro';
import { useEffect } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import type { z } from 'zod';

import { EditorGenericLabelField, EditorGenericRequiredField } from './editor-field-generic-field-forms';

/**
 * (#285) ID photo settings: the label shown on the box and whether a photo is required (on by default).
 */
const ZIdPhotoFieldFormSchema = ZIdPhotoFieldMeta.pick({
  label: true,
  required: true,
});

type TIdPhotoFieldFormSchema = z.infer<typeof ZIdPhotoFieldFormSchema>;

type EditorFieldIdPhotoFormProps = {
  value: IdPhotoFieldMeta | undefined;
  onValueChange: (value: IdPhotoFieldMeta) => void;
};

export const EditorFieldIdPhotoForm = ({
  value = {
    type: 'id_photo',
  },
  onValueChange,
}: EditorFieldIdPhotoFormProps) => {
  const form = useForm<TIdPhotoFieldFormSchema>({
    resolver: zodResolver(ZIdPhotoFieldFormSchema),
    mode: 'onChange',
    defaultValues: {
      label: value.label ?? 'ID photo',
      required: value.required !== false,
    },
  });

  const { control } = form;

  const formValues = useWatch({
    control,
  });

  // Dupecode/Inefficient: Done because native isValid won't work for our usecase.
  useEffect(() => {
    const validatedFormValues = ZIdPhotoFieldFormSchema.safeParse(formValues);

    if (validatedFormValues.success) {
      onValueChange({
        type: 'id_photo',
        ...validatedFormValues.data,
      });
    }
  }, [formValues]);

  return (
    <Form {...form}>
      <form>
        <fieldset className="flex flex-col gap-2">
          <EditorGenericLabelField formControl={form.control} />

          <EditorGenericRequiredField formControl={form.control} className="mt-2" />

          <p className="text-muted-foreground text-xs">
            <Trans>
              The signer takes or uploads a photo of the front of their photo ID. Other signers don't see it while they
              sign; it is part of the final signed copy.
            </Trans>
          </p>
        </fieldset>
      </form>
    </Form>
  );
};
