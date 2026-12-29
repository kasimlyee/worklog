'use client';

/*
 * Client Component — justified: BR-63's formatting buttons edit the text at the cursor, and
 * Preview asks the server to render it (the one Markdown renderer, html off).
 */

import { useState, type KeyboardEvent, type RefObject } from 'react';
import { applyFormat, continueList, type Format, type TextEdit } from '#src/lib/markdown-edit.ts';
import type { PreviewMarkdown } from '#src/ui/view-models/forms.ts';
import { useFormField } from './form.tsx';
import { MarkdownView } from './markdown-view.tsx';

const buttons: readonly { readonly format: Format; readonly label: string; readonly name: string; readonly keys?: string }[] = [
  { format: 'bold', label: 'B', name: 'Bold', keys: 'Ctrl+B' },
  { format: 'italic', label: 'I', name: 'Italic', keys: 'Ctrl+I' },
  { format: 'bullets', label: '• List', name: 'Bulleted list' },
  { format: 'numbers', label: '1. List', name: 'Numbered list' },
  { format: 'checklist', label: '☐ Tasks', name: 'Checklist' },
  { format: 'link', label: 'Link', name: 'Link' },
  { format: 'code', label: 'Code', name: 'Code' },
];

const pressed = 'aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:font-semibold';

/** Puts an edit into the textarea and keeps it focused. */
export function applyEdit(textarea: HTMLTextAreaElement, edit: TextEdit): void {
  textarea.value = edit.value;
  textarea.focus();
  textarea.setSelectionRange(edit.start, edit.end);
}

export function MarkdownEditor({
  name,
  label,
  maxLength,
  textareaRef,
  preview,
}: {
  readonly name: string;
  readonly label: string;
  readonly maxLength: number;
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
  readonly preview: PreviewMarkdown;
}): React.JSX.Element {
  const field = useFormField(name);
  const [mode, setMode] = useState<'write' | 'preview'>('write');
  const [html, setHtml] = useState<string | null>(null);

  const format = (chosen: Format): void => {
    const textarea = textareaRef.current;
    if (textarea !== null) {
      applyEdit(textarea, applyFormat(textarea.value, textarea.selectionStart, textarea.selectionEnd, chosen));
    }
  };

  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    const textarea = event.currentTarget;
    const shortcut = event.ctrlKey || event.metaKey ? { b: 'bold', i: 'italic' }[event.key.toLowerCase()] : undefined;
    if (shortcut === 'bold' || shortcut === 'italic') {
      event.preventDefault();
      format(shortcut);
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey && textarea.selectionStart === textarea.selectionEnd) {
      const edit = continueList(textarea.value, textarea.selectionStart);
      if (edit !== null) {
        event.preventDefault();
        applyEdit(textarea, edit);
      }
    }
  };

  const showPreview = async (): Promise<void> => {
    setMode('preview');
    setHtml(null);
    setHtml(await preview(textareaRef.current?.value ?? ''));
  };

  const hintId = `${field.id}-hint`;
  return (
    <div className="col-span-full grid content-start gap-1.5">
      <label htmlFor={field.id}>{label}</label>
      <div role="toolbar" aria-label="Description formatting" aria-controls={field.id} className="flex flex-wrap items-center gap-1">
        <button type="button" data-size="small" aria-pressed={mode === 'write'} className={pressed} onClick={() => { setMode('write'); }}>
          Write
        </button>
        <button type="button" data-size="small" aria-pressed={mode === 'preview'} className={pressed} onClick={() => { void showPreview(); }}>
          Preview
        </button>
        <span aria-hidden="true" className="mx-1 h-5 w-px bg-line" />
        {buttons.map((button) => (
          <button
            key={button.format}
            type="button"
            data-size="small"
            aria-label={button.name}
            title={button.keys === undefined ? button.name : `${button.name} (${button.keys})`}
            disabled={mode === 'preview'}
            onClick={() => {
              format(button.format);
            }}
            className={button.format === 'bold' ? 'font-bold' : button.format === 'italic' ? 'italic' : undefined}
          >
            {button.label}
          </button>
        ))}
      </div>
      <textarea
        key={field.key}
        ref={textareaRef}
        id={field.id}
        name={name}
        rows={8}
        maxLength={maxLength}
        hidden={mode === 'preview'}
        defaultValue={typeof field.echoed === 'string' ? field.echoed : ''}
        onKeyDown={keyDown}
        onFocus={(event) => {
          event.currentTarget.dataset['touched'] = 'true';
        }}
        aria-invalid={field.error === undefined ? undefined : true}
        aria-describedby={field.error === undefined ? hintId : `${hintId} ${field.errorId}`}
      />
      {mode === 'preview' ? (
        <div className="min-h-32 rounded-sm border border-line px-3 py-2" aria-live="polite">
          {html === null ? <p className="text-muted">Loading the preview…</p> : html === '' ? <p className="text-muted">Nothing to preview.</p> : <MarkdownView html={html} label="Description preview" />}
        </div>
      ) : null}
      <p id={hintId} className="text-xs text-muted">
        Markdown, as on GitHub: **bold**, _italic_, - bullets, 1. numbers. Images you attach go in where the cursor is, as [Image 1].
      </p>
      {field.error === undefined ? null : (
        <p id={field.errorId} className="text-sm font-semibold text-danger-fg">
          {field.error}
        </p>
      )}
    </div>
  );
}
