'use client';

/*
 * Client Component — justified: BR-63 uploads the chosen image and video straight to R2
 * (presigned URLs) before the report is sent, so no file passes through a function.
 */

import { useRef, type RefObject } from 'react';
import type { Option } from '#src/ui/view-models/common.ts';
import type { FormAction, FormState, PrepareUpload } from '#src/ui/view-models/forms.ts';
import { ActionForm, SelectField, TextAreaField, TextField, useFormField } from './form.tsx';

const kinds = ['image', 'video'] as const;

function failed(formData: FormData, field: string, message: string): FormState {
  const values: Record<string, string> = {};
  for (const [name, value] of formData.entries()) {
    if (typeof value === 'string') {
      values[name] = value;
    }
  }
  return { status: 'error', message: 'Please correct the highlighted fields.', fieldErrors: { [field]: message }, values };
}

function FileField({
  kind,
  label,
  accept,
  hint,
  inputRef,
}: {
  readonly kind: 'image' | 'video';
  readonly label: string;
  readonly accept: string;
  readonly hint: string;
  readonly inputRef: RefObject<HTMLInputElement | null>;
}): React.JSX.Element {
  // Errors come back under the kind ("image"), the file under `${kind}File`.
  const field = useFormField(kind);
  return (
    <div className="grid content-start gap-1.5">
      <label htmlFor={field.id}>{label}</label>
      <p id={`${field.id}-hint`} className="text-xs text-muted">
        {hint}
      </p>
      <input
        key={field.key}
        ref={inputRef}
        id={field.id}
        type="file"
        name={`${kind}File`}
        accept={accept}
        aria-invalid={field.error === undefined ? undefined : true}
        aria-describedby={field.error === undefined ? `${field.id}-hint` : `${field.id}-hint ${field.errorId}`}
      />
      {field.error === undefined ? null : (
        <p id={field.errorId} className="text-sm font-semibold text-danger-fg">
          {field.error}
        </p>
      )}
    </div>
  );
}

export function IssueReportForm({
  repositories,
  assignees,
  prepare,
  report,
}: {
  readonly repositories: readonly Option[];
  readonly assignees: readonly Option[];
  readonly prepare: PrepareUpload;
  readonly report: FormAction;
}): React.JSX.Element {
  const imageInput = useRef<HTMLInputElement>(null);
  const videoInput = useRef<HTMLInputElement>(null);
  const submit: FormAction = async (previous, formData) => {
    for (const kind of kinds) {
      // Read from the input: the file goes to R2, never in the form data.
      formData.delete(`${kind}File`);
      const file = (kind === 'image' ? imageInput : videoInput).current?.files?.[0];
      if (file === undefined) {
        continue;
      }
      const ticket = await prepare({ kind, contentType: file.type, size: file.size });
      if (!ticket.ok) {
        return failed(formData, kind, ticket.message);
      }
      const upload = await fetch(ticket.uploadUrl, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file }).catch(() => null);
      if (upload?.ok !== true) {
        return failed(formData, kind, `The ${kind} could not be uploaded. Attach it again.`);
      }
      formData.set(`${kind}Key`, ticket.key);
    }
    return await report(previous, formData);
  };
  return (
    <ActionForm action={submit} submitLabel="Report on GitHub" pendingLabel="Uploading and reporting…" label="Report an issue">
      <SelectField name="repository" label="Repository" options={repositories} emptyLabel="Choose a repository" />
      <TextField name="title" label="Title" required maxLength={256} wide />
      <TextAreaField name="description" label="Description (optional)" maxLength={10000} />
      <SelectField name="assignee" label="Assignee (optional)" options={assignees} emptyLabel="No one yet" />
      <TextField
        name="targetDate"
        label="Target date (optional)"
        type="date"
        hint="With an assignee and a Target date, Worklog copies the issue at the next sync. Without them it waits under Not scheduled yet."
      />
      <FileField inputRef={imageInput} kind="image" label="Image (optional)" accept="image/jpeg,image/png,image/webp,image/gif" hint="JPEG, PNG, WebP or GIF, up to 10 MB." />
      <FileField inputRef={videoInput} kind="video" label="Video (optional)" accept="video/mp4,video/quicktime,video/webm" hint="MP4, MOV or WebM, up to 100 MB." />
    </ActionForm>
  );
}
