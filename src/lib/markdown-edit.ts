/*
 * BR-63: the description editor's Markdown buttons, as pure text edits. Each takes the text
 * and the selection and returns the new text and where the selection goes.
 */

export type TextEdit = { readonly value: string; readonly start: number; readonly end: number };

export type Format = 'bold' | 'italic' | 'bullets' | 'numbers' | 'checklist' | 'link' | 'code';

const listPrefix = /^(\s*)(- \[[ x]\] |[-*] |\d+\. )/;

function replaceRange(text: string, start: number, end: number, insert: string): string {
  return text.slice(0, start) + insert + text.slice(end);
}

/** Wraps the selection (or a placeholder, then selected) in `before` and `after`. */
function wrap(text: string, start: number, end: number, before: string, after: string, placeholder: string): TextEdit {
  const inner = start === end ? placeholder : text.slice(start, end);
  return { value: replaceRange(text, start, end, before + inner + after), start: start + before.length, end: start + before.length + inner.length };
}

/** Puts a list marker on every selected line, or takes it off when they all have this kind. */
function toggleLines(text: string, start: number, end: number, marker: (index: number) => string, kind: RegExp): TextEdit {
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const nextBreak = text.indexOf('\n', end);
  const lineEnd = nextBreak === -1 ? text.length : nextBreak;
  const lines = text.slice(lineStart, lineEnd).split('\n');
  const remove = lines.every((line) => kind.test(line));
  const changed = lines.map((line, index) => {
    const bare = line.replace(listPrefix, '$1');
    return remove ? bare : `${marker(index)}${bare}`;
  });
  const block = changed.join('\n');
  const value = replaceRange(text, lineStart, lineEnd, block);
  // No selection: keep typing after the marker. A selection stays selected, to undo it.
  if (start === end) {
    const cursor = Math.max(lineStart, start + block.length - (lineEnd - lineStart));
    return { value, start: cursor, end: cursor };
  }
  return { value, start: lineStart, end: lineStart + block.length };
}

export function applyFormat(text: string, start: number, end: number, format: Format): TextEdit {
  switch (format) {
    case 'bold':
      return wrap(text, start, end, '**', '**', 'bold text');
    case 'italic':
      return wrap(text, start, end, '_', '_', 'italic text');
    case 'bullets':
      return toggleLines(text, start, end, () => '- ', /^\s*[-*] (?!\[[ x]\] )/);
    case 'numbers':
      return toggleLines(text, start, end, (index) => `${String(index + 1)}. `, /^\s*\d+\. /);
    case 'checklist':
      return toggleLines(text, start, end, () => '- [ ] ', /^\s*- \[[ x]\] /);
    case 'link': {
      const label = start === end ? 'link text' : text.slice(start, end);
      const url = 'https://';
      const value = replaceRange(text, start, end, `[${label}](${url})`);
      const urlStart = start + label.length + 3;
      return { value, start: urlStart, end: urlStart + url.length };
    }
    case 'code':
      return text.slice(start, end).includes('\n') ? wrap(text, start, end, '```\n', '\n```', '') : wrap(text, start, end, '`', '`', 'code');
  }
}

/**
 * Enter inside a list: starts the next item (numbers count on), or ends the list when the
 * item is empty. Null when the cursor's line is not a list item.
 */
export function continueList(text: string, cursor: number): TextEdit | null {
  const lineStart = text.lastIndexOf('\n', cursor - 1) + 1;
  const match = listPrefix.exec(text.slice(lineStart, cursor));
  if (match === null) {
    return null;
  }
  const [prefix, indent = '', marker = ''] = match;
  if (text.slice(lineStart, cursor).length === prefix.length) {
    const value = replaceRange(text, lineStart, cursor, '');
    return { value, start: lineStart, end: lineStart };
  }
  const number = /^(\d+)\. $/.exec(marker)?.[1];
  const next = indent + (number === undefined ? marker.replace('[x]', '[ ]') : `${String(Number(number) + 1)}. `);
  const insert = `\n${next}`;
  return { value: replaceRange(text, cursor, cursor, insert), start: cursor + insert.length, end: cursor + insert.length };
}

/** Puts `snippet` at the cursor, spaced from the words around it. */
export function insertAt(text: string, start: number, end: number, snippet: string): TextEdit {
  const before = start > 0 && !/\s/.test(text.charAt(start - 1)) ? ' ' : '';
  const after = end < text.length && !/\s/.test(text.charAt(end)) ? ' ' : '';
  const insert = before + snippet + after;
  const cursor = start + before.length + snippet.length;
  return { value: replaceRange(text, start, end, insert), start: cursor, end: cursor };
}

/** `[Image 2]`: how an attached image is placed in the description while writing it. */
export function fileToken(label: string): string {
  return `[${label}]`;
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Turns each file's token into a Markdown link to it (tokens already linked are left alone). */
export function expandTokens(text: string, files: readonly { readonly label: string; readonly url: string }[]): string {
  return files.reduce((current, file) => current.replace(new RegExp(`${escapeRegExp(fileToken(file.label))}(?!\\()`, 'g'), `${fileToken(file.label)}(${file.url})`), text);
}

/** The reverse of expandTokens, for text echoed back after a failed report. */
export function collapseTokens(text: string, files: readonly { readonly label: string; readonly url: string }[]): string {
  return files.reduce((current, file) => current.replaceAll(`${fileToken(file.label)}(${file.url})`, fileToken(file.label)), text);
}

/** Takes a file's token out of the text, with one of the spaces around it. */
export function removeToken(text: string, label: string): string {
  return text.replace(new RegExp(`( ?)${escapeRegExp(fileToken(label))}(?!\\()( ?)`, 'g'), (_match, before: string, after: string) =>
    before !== '' && after !== '' ? ' ' : '',
  );
}
