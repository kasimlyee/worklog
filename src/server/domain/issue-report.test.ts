import { describe, expect, it } from 'vitest';
import { isMediaKey, issueReportBody, mediaKey, mediaProblem } from './issue-report.ts';

const id = '0f1e2d3c-4b5a-4968-8776-655443322110';

describe('issue report rules', () => {
  it.each([
    ['image', 'image/png', 2_000_000, null],
    ['image', 'image/svg+xml', 1000, 'The image must be a JPEG, PNG, WebP or GIF.'],
    ['image', 'image/png', 10 * 1024 * 1024 + 1, 'The image is larger than 10 MB.'],
    ['video', 'video/mp4', 100 * 1024 * 1024, null],
    ['video', 'video/mp4', 100 * 1024 * 1024 + 1, 'The video is larger than 100 MB.'],
    ['video', 'image/png', 10, 'The video must be an MP4, MOV or WebM.'],
    ['video', 'video/webm', 0, 'The video is empty.'],
  ] as const)('BR-63: a %s of type %s and %i bytes', (kind, type, size, problem) => {
    expect(mediaProblem(kind, type, size)).toBe(problem);
  });

  it('BR-63: keys are made by the server and recognised by kind', () => {
    const key = mediaKey('video', 'video/quicktime', id, new Date('2026-12-28T10:00:00Z'));

    expect(key).toBe(`reports/2026-12/${id}.mov`);
    expect(isMediaKey('video', key)).toBe(true);
    expect(isMediaKey('image', key)).toBe(false);
    expect(isMediaKey('video', `reports/2026-12/../${id}.mov`)).toBe(false);
    expect(isMediaKey('image', 'notes/secret.png')).toBe(false);
  });

  it('BR-63: the issue text has the description, a link to each file not already in it, and who reported it', () => {
    const files = [
      { kind: 'image', url: 'https://w.example/media/a.png' },
      { kind: 'image', url: 'https://w.example/media/b.png' },
      { kind: 'video', url: 'https://w.example/media/c.mp4' },
    ] as const;
    expect(issueReportBody({ description: ' Crash on save: [Image: a.png](https://w.example/media/a.png) ', files, reporter: 'Sam' })).toBe(
      'Crash on save: [Image: a.png](https://w.example/media/a.png)\n\n**Image:** https://w.example/media/b.png\n\n**Video:** https://w.example/media/c.mp4\n\n_Reported by Sam via Worklog. Files open for signed-in Worklog users._',
    );
    expect(issueReportBody({ description: '', files: [], reporter: 'Sam' })).toBe(
      '_Reported by Sam via Worklog. Files open for signed-in Worklog users._',
    );
  });
});
