/*
 * BR-63: the rules for reporting an issue from Worklog. Pure: no I/O.
 */

export type MediaKind = 'image' | 'video';

const megabyte = 1024 * 1024;

/** What may be attached, by kind: the types GitHub itself shows, and its own size limits. */
export const mediaRules: Readonly<Record<MediaKind, { readonly types: Readonly<Record<string, string>>; readonly maxBytes: number; readonly label: string }>> = {
  image: { types: { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }, maxBytes: 10 * megabyte, label: '10 MB' },
  video: { types: { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm' }, maxBytes: 100 * megabyte, label: '100 MB' },
};

/** How many files of each kind one report may carry. */
export const mediaCounts: Readonly<Record<MediaKind, number>> = { image: 10, video: 3 };

/** Why a file cannot be attached, or null when it can. */
export function mediaProblem(kind: MediaKind, contentType: string, size: number): string | null {
  const rule = mediaRules[kind];
  if (rule.types[contentType] === undefined) {
    return kind === 'image' ? 'The image must be a JPEG, PNG, WebP or GIF.' : 'The video must be an MP4, MOV or WebM.';
  }
  if (!Number.isInteger(size) || size <= 0) {
    return `The ${kind} is empty.`;
  }
  return size > rule.maxBytes ? `The ${kind} is larger than ${rule.label}.` : null;
}

/** `reports/2026-12/<uuid>.png`: the server picks the key, never the browser. */
export function mediaKey(kind: MediaKind, contentType: string, id: string, now: Date): string {
  const ext = mediaRules[kind].types[contentType] ?? 'bin';
  return `reports/${now.toISOString().slice(0, 7)}/${id}.${ext}`;
}

const keyPattern = /^reports\/\d{4}-\d{2}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.([a-z0-9]{3,4})$/;

/** Whether a key the browser sends back is one this kind's uploads are given. */
export function isMediaKey(kind: MediaKind, key: string): boolean {
  const ext = keyPattern.exec(key)?.[1];
  return ext !== undefined && Object.values(mediaRules[kind].types).includes(ext);
}

/**
 * The GitHub issue's text: the description, links to the files it does not already link
 * (images are linked where they were placed in it), and who reported it.
 */
export function issueReportBody(report: {
  readonly description: string;
  readonly files: readonly { readonly kind: MediaKind; readonly url: string }[];
  readonly reporter: string;
}): string {
  const description = report.description.trim();
  const parts = [description];
  for (const file of report.files) {
    if (!description.includes(file.url)) {
      parts.push(`**${file.kind === 'image' ? 'Image' : 'Video'}:** ${file.url}`);
    }
  }
  parts.push(`_Reported by ${report.reporter} via Worklog. Files open for signed-in Worklog users._`);
  return parts.filter((part) => part !== '').join('\n\n');
}
