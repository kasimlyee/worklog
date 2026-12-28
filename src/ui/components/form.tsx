'use client';

/*
 * Client Component — justified: shows server validation errors next to fields without a
 * page reload (useActionState), keeping input after React's automatic form reset. Forms
 * still post natively before hydration (docs/02 §10).
 */

import { createContext, use, useActionState, useEffect, useId, useRef } from 'react';
import { useFormStatus } from 'react-dom';
import { idleForm, type FormAction, type FormState, type FormValues } from '#src/ui/view-models/forms.ts';
import type { Option } from '#src/ui/view-models/common.ts';

const fieldBox = 'grid content-start gap-1.5 data-[wide=true]:col-span-full';
const hintText = 'text-xs text-muted';
const errorText = 'text-sm font-semibold text-danger-fg';

type FieldContext = {
  readonly formId: string;
  readonly errors: Readonly<Record<string, string>>;
  readonly values: FormValues | null;
  /** Changes with every result, so fields remount with the echoed values. */
  readonly version: number;
};

const FormContext = createContext<FieldContext>({ formId: 'form', errors: {}, values: null, version: 0 });

function fieldId(formId: string, name: string): string {
  return `${formId}-${name.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
}

export type FormField = {
  readonly id: string;
  readonly errorId: string;
  readonly error: string | undefined;
  readonly echoed: string | readonly string[] | undefined;
  /** True after a failed submit: `echoed` then holds what was sent (absent = unticked). */
  readonly submitted: boolean;
  readonly key: string;
};

/** Id, error and echoed value of a field — for custom fields inside an ActionForm. */
export function useFormField(name: string): FormField {
  const context = use(FormContext);
  const id = fieldId(context.formId, name);
  return {
    id,
    errorId: `${id}-error`,
    error: context.errors[name],
    echoed: context.values?.[name],
    submitted: context.values !== null,
    key: `${name}-${String(context.version)}`,
  };
}

const useField = useFormField;

function SubmitButton({
  label,
  pendingLabel,
  variant = 'primary',
}: {
  readonly label: string;
  readonly pendingLabel: string;
  readonly variant?: 'primary' | 'secondary';
}): React.JSX.Element {
  const { pending } = useFormStatus();
  return (
    <button type="submit" data-variant={variant === 'primary' ? 'primary' : undefined} disabled={pending} aria-disabled={pending}>
      {pending ? pendingLabel : label}
    </button>
  );
}

/** Top-of-form summary with links to each invalid field; takes focus when it appears. */
export function ErrorSummary({ formId, state }: { readonly formId: string; readonly state: FormState }): React.JSX.Element | null {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.status === 'error') {
      ref.current?.focus();
    }
  }, [state]);
  if (state.status !== 'error') {
    return null;
  }
  const fields = Object.entries(state.fieldErrors).filter(([name]) => name !== 'form');
  return (
    <div ref={ref} className="rounded-md border-2 border-danger-line bg-danger-bg px-4 py-3 text-danger-fg" role="alert" tabIndex={-1}>
      <p className="font-bold">{state.message}</p>
      {fields.length > 0 ? (
        <ul className="mt-2 list-disc pl-6 [&_a]:text-inherit">
          {fields.map(([name, message]) => (
            <li key={name}>
              <a href={`#${fieldId(formId, name)}`}>{message}</a>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

type Versioned = { readonly state: FormState; readonly version: number };
const initial: Versioned = { state: idleForm, version: 0 };

type ActionFormProps = {
  readonly action: FormAction;
  readonly submitLabel: string;
  readonly pendingLabel?: string;
  readonly children: React.ReactNode;
  /** Accessible name for the form landmark. */
  readonly label: string;
  /**
   * `row`: field and button on one line — for a table cell or a one-field form. `cells`: the
   * fields, the button and the outcome become cells of the parent's grid (one table row).
   */
  readonly layout?: 'stack' | 'inline' | 'row' | 'cells';
  readonly extraActions?: React.ReactNode;
  readonly onKeyDown?: React.KeyboardEventHandler<HTMLFormElement>;
  /** Secondary for a button repeated on every row (Rename). */
  readonly submitVariant?: 'primary' | 'secondary';
};

export function ActionForm({
  action,
  submitLabel,
  pendingLabel = 'Saving…',
  children,
  label,
  layout = 'stack',
  extraActions,
  onKeyDown,
  submitVariant = 'primary',
}: ActionFormProps): React.JSX.Element {
  const [{ state, version }, formAction] = useActionState(
    async (previous: Versioned, formData: FormData): Promise<Versioned> => ({
      state: await action(previous.state, formData),
      version: previous.version + 1,
    }),
    initial,
  );
  const formId = useId().replace(/:/g, '');
  const context: FieldContext = {
    formId,
    errors: state.status === 'error' ? state.fieldErrors : {},
    values: state.status === 'error' ? state.values : null,
    version,
  };
  if (layout === 'cells') {
    return (
      <form action={formAction} aria-label={label} className="contents" data-layout={layout} noValidate onKeyDown={onKeyDown}>
        <FormContext value={context}>
          <div className="contents">{children}</div>
        </FormContext>
        <div className="flex flex-wrap gap-2">
          <SubmitButton label={submitLabel} pendingLabel={pendingLabel} variant={submitVariant} />
          {extraActions}
        </div>
        <p className={state.status === 'idle' ? 'visually-hidden' : 'col-span-full text-sm text-muted'} role="status">
          {state.status === 'error' ? state.message : state.status === 'success' ? (state.message ?? '') : ''}
        </p>
      </form>
    );
  }
  if (layout === 'row') {
    return (
      <form action={formAction} aria-label={label} className="flex flex-wrap items-start gap-2" data-layout={layout} noValidate onKeyDown={onKeyDown}>
        <FormContext value={context}>
          <div className="grid min-w-40 flex-1 gap-2 sm:max-w-sm">{children}</div>
        </FormContext>
        <div className="flex flex-wrap gap-2">
          <SubmitButton label={submitLabel} pendingLabel={pendingLabel} variant={submitVariant} />
          {extraActions}
        </div>
        {/* Field errors show under the field; this announces the outcome. */}
        <p className="visually-hidden" role="status">
          {state.status === 'error' ? state.message : state.status === 'success' ? (state.message ?? '') : ''}
        </p>
      </form>
    );
  }
  return (
    <form action={formAction} aria-label={label} className="group grid gap-5" data-layout={layout} noValidate onKeyDown={onKeyDown}>
      <ErrorSummary formId={formId} state={state} />
      {state.status === 'success' && state.message !== null ? (
        <p className="rounded-md border border-success-line bg-success-bg px-3 py-2 font-semibold text-success-fg" role="status">
          {state.message}
        </p>
      ) : null}
      <FormContext value={context}>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-x-4 gap-y-5 group-data-[layout=inline]:grid-cols-[repeat(auto-fill,minmax(10rem,1fr))]">
          {children}
        </div>
      </FormContext>
      <div className="flex flex-wrap gap-2">
        <SubmitButton label={submitLabel} pendingLabel={pendingLabel} />
        {extraActions}
      </div>
    </form>
  );
}

function FieldShell({
  id,
  errorId,
  label,
  hint,
  error,
  children,
  wide,
  hideLabel,
}: {
  readonly id: string;
  readonly errorId: string;
  readonly label: string;
  readonly hint: string | undefined;
  readonly error: string | undefined;
  readonly children: React.ReactNode;
  readonly wide: boolean | undefined;
  /** `wide`: hidden only on wide screens, where a table header names the column. */
  readonly hideLabel?: boolean | 'wide' | undefined;
}): React.JSX.Element {
  return (
    <div className={fieldBox} data-wide={wide === true ? 'true' : undefined}>
      <label htmlFor={id} className={hideLabel === true ? 'visually-hidden' : hideLabel === 'wide' ? 'text-xs text-muted md:sr-only' : undefined}>
        {label}
      </label>
      {hint === undefined ? null : (
        <p id={`${id}-hint`} className={hintText}>
          {hint}
        </p>
      )}
      {children}
      {error === undefined ? null : (
        <p id={errorId} className={errorText}>
          {error}
        </p>
      )}
    </div>
  );
}

function describedBy(id: string, hint: string | undefined, error: string | undefined): string | undefined {
  const ids = [hint === undefined ? null : `${id}-hint`, error === undefined ? null : `${id}-error`].filter((value) => value !== null);
  return ids.length === 0 ? undefined : ids.join(' ');
}

function asText(value: string | readonly string[] | undefined, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

type TextFieldProps = {
  readonly name: string;
  readonly label: string;
  readonly defaultValue?: string;
  readonly type?: 'text' | 'date' | 'url' | 'search';
  readonly hint?: string;
  readonly required?: boolean;
  readonly maxLength?: number;
  readonly autoFocus?: boolean;
  readonly placeholder?: string;
  readonly min?: string;
  readonly max?: string;
  readonly wide?: boolean;
  /** The label is read by screen readers only — when a table header already says it. */
  readonly hideLabel?: boolean | 'wide';
};

export function TextField({ name, label, defaultValue = '', type = 'text', hint, wide, hideLabel, ...rest }: TextFieldProps): React.JSX.Element {
  const field = useField(name);
  return (
    <FieldShell id={field.id} errorId={field.errorId} label={label} hint={hint} error={field.error} wide={wide} hideLabel={hideLabel}>
      <input
        key={field.key}
        id={field.id}
        name={name}
        type={type}
        defaultValue={asText(field.echoed, defaultValue)}
        aria-invalid={field.error === undefined ? undefined : true}
        aria-describedby={describedBy(field.id, hint, field.error)}
        {...rest}
      />
    </FieldShell>
  );
}

type TextAreaFieldProps = {
  readonly name: string;
  readonly label: string;
  readonly defaultValue?: string;
  readonly hint?: string;
  readonly required?: boolean;
  readonly maxLength?: number;
  readonly rows?: number;
  readonly autoFocus?: boolean;
  readonly onKeyDown?: React.KeyboardEventHandler<HTMLTextAreaElement>;
};

export function TextAreaField({ name, label, defaultValue = '', hint, ...rest }: TextAreaFieldProps): React.JSX.Element {
  const field = useField(name);
  return (
    <FieldShell id={field.id} errorId={field.errorId} label={label} hint={hint} error={field.error} wide>
      <textarea
        key={field.key}
        id={field.id}
        name={name}
        defaultValue={asText(field.echoed, defaultValue)}
        aria-invalid={field.error === undefined ? undefined : true}
        aria-describedby={describedBy(field.id, hint, field.error)}
        {...rest}
      />
    </FieldShell>
  );
}

type SelectFieldProps = {
  readonly name: string;
  readonly label: string;
  readonly options: readonly Option[];
  readonly defaultValue?: string;
  /** Label of the empty choice; omit to require a choice. */
  readonly emptyLabel?: string;
  readonly hint?: string;
  readonly hideLabel?: boolean | 'wide';
};

export function SelectField({ name, label, options, defaultValue = '', emptyLabel, hint, hideLabel }: SelectFieldProps): React.JSX.Element {
  const field = useField(name);
  return (
    <FieldShell id={field.id} errorId={field.errorId} label={label} hint={hint} error={field.error} wide={false} hideLabel={hideLabel}>
      <select
        key={field.key}
        id={field.id}
        name={name}
        defaultValue={asText(field.echoed, defaultValue)}
        aria-invalid={field.error === undefined ? undefined : true}
        aria-describedby={describedBy(field.id, hint, field.error)}
      >
        {emptyLabel === undefined ? null : <option value="">{emptyLabel}</option>}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </FieldShell>
  );
}

type CheckboxGroupProps = {
  readonly name: string;
  readonly legend: string;
  readonly options: readonly Option[];
  readonly defaultValues?: readonly string[];
  readonly hint?: string;
  /** Long lists (issues, plan items) scroll inside a box instead of growing the form. */
  readonly scrollable?: boolean;
};

export function CheckboxGroupField({ name, legend, options, defaultValues = [], hint, scrollable = false }: CheckboxGroupProps): React.JSX.Element {
  const field = useField(name);
  const echoed = field.echoed;
  const checked = new Set(echoed === undefined ? defaultValues : typeof echoed === 'string' ? [echoed] : echoed);
  return (
    <fieldset
      id={field.id}
      className={fieldBox}
      data-wide="true"
      aria-invalid={field.error === undefined ? undefined : true}
      aria-describedby={describedBy(field.id, hint, field.error)}
    >
      <legend>{legend}</legend>
      {hint === undefined ? null : (
        <p id={`${field.id}-hint`} className={hintText}>
          {hint}
        </p>
      )}
      {options.length === 0 ? <p className="muted">Nothing to choose yet.</p> : null}
      <div
        className="flex flex-wrap gap-x-5 gap-y-2 data-[scrollable=true]:max-h-44 data-[scrollable=true]:flex-col data-[scrollable=true]:flex-nowrap data-[scrollable=true]:gap-1 data-[scrollable=true]:overflow-y-auto data-[scrollable=true]:rounded-sm data-[scrollable=true]:border data-[scrollable=true]:border-line data-[scrollable=true]:bg-surface data-[scrollable=true]:px-3 data-[scrollable=true]:py-2"
        data-scrollable={scrollable ? 'true' : undefined}
        key={field.key}
      >
        {options.map((option) => (
          <label key={option.value} className="inline-flex min-h-8 items-center gap-2 text-base font-normal">
            <input type="checkbox" name={name} value={option.value} defaultChecked={checked.has(option.value)} />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
      {field.error === undefined ? null : (
        <p id={field.errorId} className={errorText}>
          {field.error}
        </p>
      )}
    </fieldset>
  );
}

/** A hidden value that travels with the form (ids, period starts). */
export function HiddenField({ name, value }: { readonly name: string; readonly value: string }): React.JSX.Element {
  return <input type="hidden" name={name} value={value} />;
}
