'use client';

/*
 * Client Component — justified: BR-63 uploads the chosen image and video straight to R2
 * (presigned URLs) before the report is sent, so no file passes through a function. It also
 * previews each file and shows the upload's progress.
 */

import Image from 'next/image';
import { useEffect, useRef, useState, type DragEvent } from 'react';
import type { Option } from '#src/ui/view-models/common.ts';
import { collapseTokens, expandTokens, fileToken, insertAt, removeToken } from '#src/lib/markdown-edit.ts';
import type { FormAction, FormState, MediaLimitsVM, PrepareUpload, PreviewMarkdown } from '#src/ui/view-models/forms.ts';
import { ActionForm, SelectField, TextField, useFormField } from './form.tsx';
import { applyEdit, MarkdownEditor } from './markdown-editor.tsx';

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

/** A preview URL for the chosen file, made after mount and released when the file changes or the form goes away. */
function usePreview(file: File | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (file === null) {
      return undefined;
    }
    const made = URL.createObjectURL(file);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the URL must be made and revoked in the same effect, or React's dev double-run revokes a URL still shown
    setUrl(made);
    return () => {
      URL.revokeObjectURL(made);
    };
  }, [file]);
  return file === null ? null : url;
}

/** A chosen file: uploading (no key yet), uploaded (key), or failed (problem). */
type Attachment = {
  readonly id: number;
  readonly kind: Kind;
  /** `Image 3`: shown on its tile, and as `[Image 3]` where it sits in the description. */
  readonly label: string;
  readonly file: File;
  readonly progress: number | null;
  readonly key: string | null;
  readonly viewUrl: string | null;
  readonly problem: string | null;
};

/** The uploaded images' tokens and where they link to. */
function imageFiles(attachments: readonly Attachment[]): readonly { readonly label: string; readonly url: string }[] {
  return attachments.flatMap((item) => (item.kind === 'image' && item.viewUrl !== null ? [{ label: item.label, url: item.viewUrl }] : []));
}

function AttachmentTile({
  attachment,
  onRemove,
  onRetry,
}: {
  readonly attachment: Attachment;
  readonly onRemove: () => void;
  readonly onRetry: () => void;
}): React.JSX.Element {
  const { kind, label, file, progress, key, problem } = attachment;
  const preview = usePreview(file);
  return (
    <li className="relative grid content-start gap-1 rounded-md border border-line p-1.5 text-xs" aria-label={`${label}: ${file.name}`}>
      {preview === null ? null : kind === 'image' ? (
        // A local blob preview: nothing to optimise.
        <Image src={preview} alt={`Preview of ${file.name}`} width={160} height={96} unoptimized className="h-20 w-full rounded-sm object-cover" />
      ) : (
        <video src={preview} muted className="h-20 w-full rounded-sm object-cover" aria-label={`Preview of ${file.name}`} />
      )}
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${label} (${file.name})`}
        title="Remove"
        className="absolute right-2.5 top-2.5 grid size-6 min-h-0 place-items-center rounded-full border border-line bg-surface p-0 text-sm leading-none"
      >
        ×
      </button>
      <span className="font-semibold">{label}</span>
      <span className="truncate text-muted" title={file.name}>
        {file.name} ({sizeLabel(file.size)})
      </span>
      {progress === null ? (
        key === null || problem !== null ? null : <span className="text-muted">Uploaded</span>
      ) : (
        <progress max={1} value={progress} aria-label={`Uploading ${file.name}`} className="h-1.5 w-full">
          {Math.round(progress * 100)}%
        </progress>
      )}
      {problem === null ? null : (
        <>
          <span className="font-semibold text-danger-fg">{problem}</span>
          <button type="button" data-size="small" onClick={onRetry}>
            Retry
          </button>
        </>
      )}
    </li>
  );
}

function MediaPicker({
  kind,
  label,
  limits,
  attachments,
  problem,
  onChoose,
  onRemove,
  onRetry,
}: {
  readonly kind: Kind;
  readonly label: string;
  readonly limits: MediaLimitsVM[Kind];
  readonly attachments: readonly Attachment[];
  readonly problem: string | null;
  readonly onChoose: (files: readonly File[]) => void;
  readonly onRemove: (attachment: Attachment) => void;
  readonly onRetry: (attachment: Attachment) => void;
}): React.JSX.Element {
  // Errors come back under the kind ("image").
  const field = useFormField(kind);
  const [dragging, setDragging] = useState(false);
  const error = problem ?? field.error;
  const full = attachments.length >= limits.max;
  const drop = (event: DragEvent<HTMLElement>): void => {
    event.preventDefault();
    setDragging(false);
    onChoose([...event.dataTransfer.files]);
  };
  const plural = kind === 'image' ? 'images' : 'videos';
  const hint = `${limits.formats}, up to ${limits.label} each; at most ${String(limits.max)} ${plural}.`;
  const describedBy = error === undefined ? `${field.id}-hint` : `${field.id}-hint ${field.errorId}`;
  return (
    <div className="col-span-full grid content-start gap-1.5">
      <span className="font-semibold">{label}</span>
      {full ? (
        <p id={`${field.id}-hint`} className="text-sm text-muted">
          {String(limits.max)} {plural} attached, the most a report can carry.
        </p>
      ) : (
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
          className="grid cursor-pointer place-items-center gap-1 rounded-md border-2 border-dashed border-line-strong px-4 py-4 text-center text-sm focus-within:outline focus-within:outline-2 data-[dragging=true]:border-accent data-[dragging=true]:bg-accent-soft"
        >
          <span className="font-semibold">Drop {plural} here, or click to choose</span>
          <span id={`${field.id}-hint`} className="text-xs text-muted">
            {hint}
          </span>
          <input
            key={field.key}
            id={field.id}
            type="file"
            multiple
            accept={limits.accept.join(',')}
            className="visually-hidden"
            aria-label={label}
            aria-invalid={error === undefined ? undefined : true}
            aria-describedby={describedBy}
            onChange={(event) => {
              const input = event.currentTarget;
              onChoose([...(input.files ?? [])]);
              // The same file can be chosen again after it is removed.
              input.value = '';
            }}
          />
        </label>
      )}
      {attachments.length === 0 ? null : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-2" aria-label={`Chosen ${plural}`}>
          {attachments.map((attachment) => (
            <AttachmentTile
              key={attachment.id}
              attachment={attachment}
              onRemove={() => {
                onRemove(attachment);
              }}
              onRetry={() => {
                onRetry(attachment);
              }}
            />
          ))}
        </ul>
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
  preview,
  report,
  upload = xhrUpload,
}: {
  readonly repositories: readonly Option[];
  readonly limits: MediaLimitsVM;
  /** Only the owner assigns, dates and prioritises; members' reports wait for that (BR-63). */
  readonly owner: { readonly assignees: readonly Option[] } | null;
  readonly prepare: PrepareUpload;
  readonly preview: PreviewMarkdown;
  readonly report: FormAction;
  readonly upload?: Uploader;
}): React.JSX.Element {
  const [attachments, setAttachments] = useState<readonly Attachment[]>([]);
  const [problems, setProblems] = useState<Record<Kind, string | null>>({ image: null, video: null });
  const description = useRef<HTMLTextAreaElement | null>(null);
  const nextId = useRef(0);
  // Numbers are never reused while the form is open, so a token always means one image.
  const numbers = useRef<Record<Kind, number>>({ image: 0, video: 0 });

  const change = (id: number, patch: Partial<Attachment>): void => {
    setAttachments((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  /** Places the images' tokens where the description's cursor was (at the end if never used). */
  const placeImages = (added: readonly Attachment[]): void => {
    const textarea = description.current;
    const tokens = added.filter((item) => item.kind === 'image').map((item) => fileToken(item.label)).join(' ');
    if (textarea === null || tokens === '') {
      return;
    }
    const { value } = textarea;
    const atEnd = value === '' ? tokens : `${value}\n${tokens}`;
    applyEdit(
      textarea,
      textarea.dataset['touched'] === 'true'
        ? insertAt(value, textarea.selectionStart, textarea.selectionEnd, tokens)
        : { value: atEnd, start: atEnd.length, end: atEnd.length },
    );
  };

  const send = async (attachment: Attachment): Promise<void> => {
    const { id, kind, file } = attachment;
    change(id, { problem: null, progress: 0 });
    const ticket = await prepare({ kind, contentType: file.type, size: file.size });
    if (!ticket.ok) {
      change(id, { problem: ticket.message, progress: null });
      return;
    }
    const arrived = await upload(ticket.uploadUrl, file, (fraction) => {
      change(id, { progress: fraction });
    });
    if (!arrived) {
      change(id, { problem: `${file.name} could not be uploaded. Try again.`, progress: null });
      return;
    }
    change(id, { key: ticket.key, viewUrl: ticket.viewUrl, problem: null, progress: null });
  };

  const choose = (kind: Kind, files: readonly File[]): void => {
    const rule = limits[kind];
    const room = rule.max - attachments.filter((item) => item.kind === kind).length;
    const wrongType = files.find((file) => !rule.accept.includes(file.type));
    const tooLarge = files.find((file) => file.size > rule.maxBytes);
    const fitting = files.filter((file) => rule.accept.includes(file.type) && file.size <= rule.maxBytes);
    const name = kind === 'image' ? 'Image' : 'Video';
    const added = fitting.slice(0, Math.max(0, room)).map((file): Attachment => {
      numbers.current[kind] += 1;
      return { id: nextId.current++, kind, label: `${name} ${String(numbers.current[kind])}`, file, progress: 0, key: null, viewUrl: null, problem: null };
    });
    const problem =
      wrongType !== undefined
        ? `${wrongType.name}: the ${kind} must be ${rule.formats}.`
        : tooLarge !== undefined
          ? `${tooLarge.name} is larger than ${rule.label}.`
          : fitting.length > added.length
            ? `A report carries at most ${String(rule.max)} ${kind}s; ${String(fitting.length - added.length)} not added.`
            : null;
    setProblems((current) => ({ ...current, [kind]: problem }));
    setAttachments((current) => [...current, ...added]);
    placeImages(added);
    for (const attachment of added) {
      void send(attachment);
    }
  };

  const remove = (attachment: Attachment): void => {
    setAttachments((current) => current.filter((item) => item.id !== attachment.id));
    setProblems((current) => ({ ...current, [attachment.kind]: null }));
    const textarea = description.current;
    if (attachment.kind === 'image' && textarea !== null) {
      textarea.value = removeToken(textarea.value, attachment.label);
    }
  };

  const submit: FormAction = async (previous, formData) => {
    for (const kind of kinds) {
      const mine = attachments.filter((item) => item.kind === kind);
      if (mine.some((item) => item.problem !== null)) {
        return failed(formData, kind, `Retry or remove the ${kind}s that did not upload.`);
      }
      if (mine.some((item) => item.key === null)) {
        return failed(formData, kind, `Wait for the ${kind}s to finish uploading.`);
      }
      for (const item of mine) {
        formData.append(`${kind}Keys`, item.key ?? '');
      }
    }
    const images = imageFiles(attachments);
    const written = formData.get('description');
    formData.set('description', expandTokens(typeof written === 'string' ? written : '', images));
    const result = await report(previous, formData);
    if (result.status === 'success') {
      setAttachments([]);
      numbers.current = { image: 0, video: 0 };
      return result;
    }
    // The text comes back as written, with tokens rather than links.
    if (result.status !== 'error') {
      return result;
    }
    const echoed = result.values['description'];
    return typeof echoed === 'string' ? { ...result, values: { ...result.values, description: collapseTokens(echoed, images) } } : result;
  };

  return (
    <ActionForm action={submit} submitLabel="Report on GitHub" pendingLabel="Reporting…" label="Report an issue">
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
      <MarkdownEditor
        name="description"
        label="Description (optional)"
        maxLength={10000}
        textareaRef={description}
        preview={(text) => preview(expandTokens(text, imageFiles(attachments)))}
      />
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
          label={kind === 'image' ? 'Images (optional)' : 'Videos (optional)'}
          limits={limits[kind]}
          attachments={attachments.filter((item) => item.kind === kind)}
          problem={problems[kind]}
          onChoose={(files) => {
            choose(kind, files);
          }}
          onRemove={remove}
          onRetry={(attachment) => {
            void send(attachment);
          }}
        />
      ))}
    </ActionForm>
  );
}
