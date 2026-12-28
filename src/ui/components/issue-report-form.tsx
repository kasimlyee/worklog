'use client';

/*
 * Client Component — justified: BR-63 uploads the chosen image and video straight to R2
 * (presigned URLs) before the report is sent, so no file passes through a function. It also
 * previews each file and shows the upload's progress.
 */

import Image from 'next/image';
import { useEffect, useMemo, useState, type DragEvent } from 'react';
import type { Option } from '#src/ui/view-models/common.ts';
import type { FormAction, FormState, MediaLimitsVM, PrepareUpload } from '#src/ui/view-models/forms.ts';
import { ActionForm, SelectField, TextAreaField, TextField, useFormField } from './form.tsx';

type Kind = 'image' | 'video';

const kinds: readonly Kind[] = ['image', 'video'];

/** Sends one file to its presigned URL, reporting progress from 0 to 1. Resolves whether it arrived. */
export type Uploader = (url: string, file: File, onProgress: (fraction: number) => void) => Promise<boolean>;

// XMLHttpRequest, not fetch: only it reports upload progress.
const xhrUpload: Uploader = (url, file, onProgress) =>
  new Promise((resolve) => {
    const request = new XMLHttpRequest();
    request.open('PUT', url);
    request.setRequestHeader('Content-Type', file.type);
    request.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) {
        onProgress(event.loaded / event.total);
      }
    });
    request.addEventListener('load', () => {
      resolve(request.status >= 200 && request.status < 300);
    });
    request.addEventListener('error', () => {
      resolve(false);
    });
    request.send(file);
  });

function failed(formData: FormData, field: string, message: string): FormState {
  const values: Record<string, string> = {};
  for (const [name, value] of formData.entries()) {
    if (typeof value === 'string') {
      values[name] = value;
    }
  }
  return { status: 'error', message: 'Please correct the highlighted fields.', fieldErrors: { [field]: message }, values };
}

function sizeLabel(bytes: number): string {
  return bytes < 1024 * 1024 ? `${String(Math.max(1, Math.round(bytes / 1024)))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** A preview URL for the chosen file, released when the file changes or the form goes away. */
function usePreview(file: File | null): string | null {
  const url = useMemo(() => (file === null ? null : URL.createObjectURL(file)), [file]);
  useEffect(
    () => () => {
      if (url !== null) {
        URL.revokeObjectURL(url);
      }
    },
    [url],
  );
  return url;
}

function MediaPicker({
  kind,
  label,
  limits,
  file,
  progress,
  problem,
  onChoose,
  onRemove,
}: {
  readonly kind: Kind;
  readonly label: string;
  readonly limits: MediaLimitsVM[Kind];
  readonly file: File | null;
  readonly progress: number | null;
  readonly problem: string | null;
  readonly onChoose: (file: File) => void;
  readonly onRemove: () => void;
}): React.JSX.Element {
  // Errors come back under the kind ("image").
  const field = useFormField(kind);
  const preview = usePreview(file);
  const [dragging, setDragging] = useState(false);
  const error = problem ?? field.error;
  const drop = (event: DragEvent<HTMLElement>): void => {
    event.preventDefault();
    setDragging(false);
    const dropped = event.dataTransfer.files[0];
    if (dropped !== undefined) {
      onChoose(dropped);
    }
  };
  const describedBy = error === undefined ? `${field.id}-hint` : `${field.id}-hint ${field.errorId}`;
  return (
    <div className="grid content-start gap-1.5">
      <span className="font-semibold">{label}</span>
      {file === null ? (
        <label
          htmlFor={field.id}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => {
            setDragging(false);
          }}
          onDrop={drop}
          data-dragging={dragging ? 'true' : undefined}
          className="grid cursor-pointer place-items-center gap-1 rounded-md border-2 border-dashed border-line-strong px-4 py-6 text-center text-sm focus-within:outline focus-within:outline-2 data-[dragging=true]:border-accent data-[dragging=true]:bg-accent-soft"
        >
          <span className="font-semibold">Drop {kind === 'image' ? 'an image' : 'a video'} here, or click to choose</span>
          <span id={`${field.id}-hint`} className="text-xs text-muted">
            {limits.formats}, up to {limits.label}.
          </span>
          <input
            key={field.key}
            id={field.id}
            type="file"
            accept={limits.accept.join(',')}
            className="visually-hidden"
            aria-label={label}
            aria-invalid={error === undefined ? undefined : true}
            aria-describedby={describedBy}
            onChange={(event) => {
              const chosen = event.currentTarget.files?.[0];
              if (chosen !== undefined) {
                onChoose(chosen);
              }
            }}
          />
        </label>
      ) : (
        <div className="grid gap-2 rounded-md border border-line p-3" aria-label={`Chosen ${kind}`} role="group">
          {preview === null ? null : kind === 'image' ? (
            // A local blob preview: nothing to optimise.
            <Image src={preview} alt={`Preview of ${file.name}`} width={384} height={192} unoptimized className="max-h-48 w-auto rounded object-contain" />
          ) : (
            <video src={preview} controls muted className="max-h-48 rounded" aria-label={`Preview of ${file.name}`} />
          )}
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="grow break-all">
              {file.name} <span className="text-muted">({sizeLabel(file.size)})</span>
            </span>
            <button type="button" data-size="small" onClick={onRemove} disabled={progress !== null}>
              Remove
            </button>
          </div>
          {progress === null ? null : (
            <progress max={1} value={progress} aria-label={`Uploading the ${kind}`} className="w-full">
              {Math.round(progress * 100)}%
            </progress>
          )}
          <span id={`${field.id}-hint`} className="visually-hidden">
            {limits.formats}, up to {limits.label}.
          </span>
        </div>
      )}
      {error === undefined ? null : (
        <p id={field.errorId} className="text-sm font-semibold text-danger-fg">
          {error}
        </p>
      )}
    </div>
  );
}

/** BR-64: the other repositories the same work is opened in, each with its own assignee (owner only). */
function AlsoOpenIn({ repositories, assignees }: { readonly repositories: readonly Option[]; readonly assignees: readonly Option[] | null }): React.JSX.Element | null {
  const field = useFormField('alsoIn');
  if (repositories.length < 2) {
    return null;
  }
  const echoed = field.echoed;
  const ticked = new Set(echoed === undefined ? [] : typeof echoed === 'string' ? [echoed] : echoed);
  return (
    <fieldset id={field.id} className="col-span-full grid content-start gap-1.5" aria-invalid={field.error === undefined ? undefined : true} aria-describedby={field.error === undefined ? undefined : field.errorId}>
      <legend>Also open in (optional)</legend>
      <p className="text-xs text-muted">Tick each other repository the work needs; each gets its own linked issue{assignees === null ? '' : ' and assignee'}.</p>
      <div className="grid gap-x-6 gap-y-1 rounded-sm border border-line px-3 py-2 md:grid-cols-2" key={field.key}>
        {repositories.map((repository) => (
          <AlsoOpenInRow key={repository.value} repository={repository} assignees={assignees} ticked={ticked.has(repository.value)} />
        ))}
      </div>
      {field.error === undefined ? null : (
        <p id={field.errorId} className="text-sm font-semibold text-danger-fg">
          {field.error}
        </p>
      )}
    </fieldset>
  );
}

function AlsoOpenInRow({ repository, assignees, ticked }: { readonly repository: Option; readonly assignees: readonly Option[] | null; readonly ticked: boolean }): React.JSX.Element {
  const assignee = useFormField(`alsoAssignee:${repository.value}`);
  const [checked, setChecked] = useState(ticked);
  const name = repository.label.split('/').pop() ?? repository.label;
  return (
    <div className="flex min-h-10 items-center justify-between gap-3">
      <label className="inline-flex min-w-0 items-center gap-2 text-base font-normal" title={repository.label}>
        <input
          type="checkbox"
          name="alsoIn"
          value={repository.value}
          checked={checked}
          onChange={(event) => {
            setChecked(event.currentTarget.checked);
          }}
        />
        <span className="truncate">{name}</span>
      </label>
      {assignees === null || !checked ? null : (
        <select
          key={assignee.key}
          name={`alsoAssignee:${repository.value}`}
          aria-label={`Assignee in ${repository.label}`}
          defaultValue={typeof assignee.echoed === 'string' ? assignee.echoed : ''}
          className="min-h-8 w-44 shrink-0 py-1 text-sm"
        >
          <option value="">No one yet</option>
          {assignees.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

export function IssueReportForm({
  repositories,
  limits,
  owner,
  prepare,
  report,
  upload = xhrUpload,
}: {
  readonly repositories: readonly Option[];
  readonly limits: MediaLimitsVM;
  /** Only the owner assigns, dates and prioritises; members' reports wait for that (BR-63). */
  readonly owner: { readonly assignees: readonly Option[] } | null;
  readonly prepare: PrepareUpload;
  readonly report: FormAction;
  readonly upload?: Uploader;
}): React.JSX.Element {
  const [files, setFiles] = useState<Record<Kind, File | null>>({ image: null, video: null });
  const [progress, setProgress] = useState<Record<Kind, number | null>>({ image: null, video: null });
  const [problems, setProblems] = useState<Record<Kind, string | null>>({ image: null, video: null });

  const choose = (kind: Kind, file: File): void => {
    const rule = limits[kind];
    const problem = !rule.accept.includes(file.type)
      ? `The ${kind} must be ${rule.formats}.`
      : file.size > rule.maxBytes
        ? `The ${kind} is larger than ${rule.label}.`
        : null;
    setProblems((current) => ({ ...current, [kind]: problem }));
    setFiles((current) => ({ ...current, [kind]: problem === null ? file : null }));
  };

  const submit: FormAction = async (previous, formData) => {
    for (const kind of kinds) {
      const file = files[kind];
      if (file === null) {
        continue;
      }
      const ticket = await prepare({ kind, contentType: file.type, size: file.size });
      if (!ticket.ok) {
        return failed(formData, kind, ticket.message);
      }
      setProgress((current) => ({ ...current, [kind]: 0 }));
      const arrived = await upload(ticket.uploadUrl, file, (fraction) => {
        setProgress((current) => ({ ...current, [kind]: fraction }));
      });
      setProgress((current) => ({ ...current, [kind]: null }));
      if (!arrived) {
        return failed(formData, kind, `The ${kind} could not be uploaded. Try again.`);
      }
      formData.set(`${kind}Key`, ticket.key);
    }
    const result = await report(previous, formData);
    if (result.status === 'success') {
      setFiles({ image: null, video: null });
    }
    return result;
  };

  return (
    <ActionForm action={submit} submitLabel="Report on GitHub" pendingLabel="Uploading and reporting…" label="Report an issue">
      <SelectField name="repository" label="Repository" options={repositories} emptyLabel="Choose a repository" />
      <TextField name="title" label="Title" required maxLength={256} wide />
      <SelectField
        name="kind"
        label="Type (optional)"
        options={[
          { value: 'bug', label: 'Bug' },
          { value: 'feature', label: 'Feature' },
          { value: 'task', label: 'Task (small change or chore)' },
        ]}
        emptyLabel="Not set"
      />
      <TextAreaField name="description" label="Description (optional)" maxLength={10000} />
      <AlsoOpenIn repositories={repositories} assignees={owner?.assignees ?? null} />
      {owner === null ? null : (
        <>
          <SelectField name="assignee" label="Assignee (optional)" options={owner.assignees} emptyLabel="No one yet" />
          <TextField name="targetDate" label="Target date (optional)" type="date" />
          <SelectField
            name="priority"
            label="Priority (optional)"
            options={[
              { value: 'urgent', label: 'Urgent' },
              { value: 'high', label: 'High' },
              { value: 'medium', label: 'Medium' },
              { value: 'low', label: 'Low' },
            ]}
            emptyLabel="Not set"
          />
          <p className="text-sm text-muted">With an assignee and a Target date, Worklog copies the issue at the next sync. Without them it waits under Not scheduled yet.</p>
        </>
      )}
      {kinds.map((kind) => (
        <MediaPicker
          key={kind}
          kind={kind}
          label={kind === 'image' ? 'Image (optional)' : 'Video (optional)'}
          limits={limits[kind]}
          file={files[kind]}
          progress={progress[kind]}
          problem={problems[kind]}
          onChoose={(file) => {
            choose(kind, file);
          }}
          onRemove={() => {
            setFiles((current) => ({ ...current, [kind]: null }));
            setProblems((current) => ({ ...current, [kind]: null }));
          }}
        />
      ))}
    </ActionForm>
  );
}
