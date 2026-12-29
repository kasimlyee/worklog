/* docs/04 §2.3: forms receive their action as `(state, formData) => Promise<State>`. */

export type FormValues = Readonly<Record<string, string | readonly string[]>>;

export type FormState =
  | { readonly status: 'idle' }
  | { readonly status: 'success'; readonly message: string | null }
  | {
      readonly status: 'error';
      /** Shown at the top of the form, e.g. "Please correct the highlighted fields." */
      readonly message: string;
      readonly fieldErrors: Readonly<Record<string, string>>;
      /** What was submitted, so fields keep their input after React resets the form. */
      readonly values: FormValues;
    };

export type FormAction = (state: FormState, formData: FormData) => Promise<FormState>;

/** A one-click action (status change, delete, archive). Failures surface on the error page. */
export type PlainAction = (formData: FormData) => Promise<void>;

export const idleForm: FormState = { status: 'idle' };

/** BR-63: where the browser may upload one file, or why it may not. */
/** `viewUrl`: the file's Worklog address, linked in the description. */
export type UploadTicket = { readonly ok: true; readonly key: string; readonly uploadUrl: string; readonly viewUrl: string } | { readonly ok: false; readonly message: string };

/** BR-63: what the browser may attach, checked before uploading (the server checks again). */
export type MediaLimitsVM = Readonly<
  Record<'image' | 'video', { readonly accept: readonly string[]; readonly maxBytes: number; readonly label: string; readonly formats: string; readonly max: number }>
>;

/** BR-63: the description rendered as Markdown, for the editor's Preview. */
export type PreviewMarkdown = (source: string) => Promise<string>;

export type PrepareUpload = (input: { readonly kind: 'image' | 'video'; readonly contentType: string; readonly size: number }) => Promise<UploadTicket>;
