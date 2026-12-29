import { describe, expect, it } from 'vitest';
import { applyFormat, collapseTokens, continueList, expandTokens, insertAt, removeToken } from './markdown-edit.ts';

describe('description editor (BR-63)', () => {
  it('BR-63: bold, italic, code and link wrap the selection, or insert a selected placeholder', () => {
    expect(applyFormat('save fails', 0, 4, 'bold')).toEqual({ value: '**save** fails', start: 2, end: 6 });
    expect(applyFormat('', 0, 0, 'italic')).toEqual({ value: '_italic text_', start: 1, end: 12 });
    expect(applyFormat('run npm test', 4, 12, 'code')).toEqual({ value: 'run `npm test`', start: 5, end: 13 });
    expect(applyFormat('a\nb', 0, 3, 'code').value).toBe('```\na\nb\n```');
    expect(applyFormat('see docs', 4, 8, 'link')).toEqual({ value: 'see [docs](https://)', start: 11, end: 19 });
  });

  it('BR-63: bullets, numbers and checklists mark every selected line, and take the marks off again', () => {
    const numbered = applyFormat('intro\nopen app\ntap save', 8, 18, 'numbers');
    expect(numbered.value).toBe('intro\n1. open app\n2. tap save');
    expect(applyFormat(numbered.value, numbered.start, numbered.end, 'numbers').value).toBe('intro\nopen app\ntap save');
    expect(applyFormat('one\ntwo', 0, 7, 'bullets').value).toBe('- one\n- two');
    expect(applyFormat('- one', 0, 0, 'checklist').value).toBe('- [ ] one');
    expect(applyFormat('Steps\n', 6, 6, 'numbers')).toEqual({ value: 'Steps\n1. ', start: 9, end: 9 });
    expect(applyFormat('a\n- item', 8, 8, 'bullets')).toEqual({ value: 'a\nitem', start: 6, end: 6 });
    expect(applyFormat('1. one', 0, 0, 'bullets').value).toBe('- one');
  });

  it('BR-63: Enter in a list starts the next item, and on an empty item ends the list', () => {
    expect(continueList('1. open app', 11)).toEqual({ value: '1. open app\n2. ', start: 15, end: 15 });
    expect(continueList('  - a', 5)?.value).toBe('  - a\n  - ');
    expect(continueList('- [x] done', 10)?.value).toBe('- [x] done\n- [ ] ');
    expect(continueList('- a\n- ', 6)).toEqual({ value: '- a\n', start: 4, end: 4 });
    expect(continueList('plain text', 10)).toBeNull();
  });

  it('BR-63: a file link goes in at the cursor, spaced from the words around it', () => {
    expect(insertAt('see here', 3, 3, '[Image: a.png](u)')).toEqual({ value: 'see [Image: a.png](u) here', start: 21, end: 21 });
    expect(insertAt('', 0, 0, '[Image: a.png](u)').value).toBe('[Image: a.png](u)');
  });

  it('BR-63: image tokens become links when sent, back to tokens when echoed, and go when the image is removed', () => {
    const files = [
      { label: 'Image 1', url: 'https://w.example/media/a.png' },
      { label: 'Image 10', url: 'https://w.example/media/j.png' },
    ];
    const text = 'Step 2 [Image 1] fails; see [Image 10] and [Image 1]';
    const sent = expandTokens(text, files);
    expect(sent).toBe('Step 2 [Image 1](https://w.example/media/a.png) fails; see [Image 10](https://w.example/media/j.png) and [Image 1](https://w.example/media/a.png)');
    expect(expandTokens(sent, files)).toBe(sent);
    expect(collapseTokens(sent, files)).toBe(text);
    expect(removeToken(text, 'Image 1')).toBe('Step 2 fails; see [Image 10] and');
    expect(removeToken('[Image 1]\nnext', 'Image 1')).toBe('\nnext');
    expect(removeToken('[Image 1] [Image 2]', 'Image 1')).toBe('[Image 2]');
  });
});
