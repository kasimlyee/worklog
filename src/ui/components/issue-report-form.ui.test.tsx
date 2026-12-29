import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { FormAction, MediaLimitsVM, PrepareUpload, PreviewMarkdown } from '#src/ui/view-models/forms.ts';
import { IssueReportForm, type Uploader } from './issue-report-form.tsx';

const repositories = [{ value: 'acme/app', label: 'acme/app' }];
const owner = { assignees: [{ value: 'sam-dev', label: 'Sam (sam-dev)' }] };
const limits: MediaLimitsVM = {
  image: { accept: ['image/png', 'image/jpeg'], maxBytes: 10, label: '10 bytes', formats: 'PNG or JPEG', max: 2 },
  video: { accept: ['video/mp4'], maxBytes: 100, label: '100 bytes', formats: 'MP4', max: 1 },
};

// jsdom has no object URLs for previews.
URL.createObjectURL = () => 'blob:preview';
URL.revokeObjectURL = () => undefined;

const preview = vi.fn<PreviewMarkdown>(() => Promise.resolve('<p><strong>Rendered</strong></p>'));

/** Each prepared upload gets its own key, from k0. */
function preparing(): ReturnType<typeof vi.fn<PrepareUpload>> {
  let next = 0;
  return vi.fn<PrepareUpload>(({ contentType }) => {
    const key = `reports/2026-12/k${String(next++)}.${contentType.split('/')[1] ?? ''}`;
    return Promise.resolve({ ok: true, key, uploadUrl: 'https://r2.example/put', viewUrl: `https://w.example/media/${key}` });
  });
}

const png = (name: string): File => new File(['png'], name, { type: 'image/png' });
const description = (): HTMLTextAreaElement => screen.getByLabelText<HTMLTextAreaElement>('Description (optional)');

describe('report an issue form (BR-63)', () => {
  it('BR-63: uploads each image as it is chosen, with progress, puts its [Image N] token in the description, then reports their keys, the links and the owner’s fields', async () => {
    const upload = vi.fn<Uploader>((_url, _file, onProgress) => {
      onProgress(0.5);
      return Promise.resolve(true);
    });
    const prepare = preparing();
    const sent: FormData[] = [];
    const report: FormAction = (_state, formData) => {
      sent.push(formData);
      return Promise.resolve({ status: 'success', message: 'Opened on GitHub' });
    };
    render(<IssueReportForm repositories={repositories} limits={limits} owner={owner} prepare={prepare} preview={preview} report={report} upload={upload} />);

    await userEvent.selectOptions(screen.getByLabelText('Repository'), 'acme/app');
    await userEvent.type(screen.getByLabelText('Title'), 'Save fails');
    await userEvent.selectOptions(screen.getByLabelText('Type (optional)'), 'bug');
    await userEvent.selectOptions(screen.getByLabelText('Assignee (optional)'), 'sam-dev');
    await userEvent.type(screen.getByLabelText('Target date (optional)'), '2026-12-31');
    await userEvent.selectOptions(screen.getByLabelText('Priority (optional)'), 'urgent');
    await userEvent.type(description(), 'Before after');
    description().setSelectionRange(7, 7);
    await userEvent.upload(screen.getByLabelText('Images (optional)'), [png('shot.png'), png('two.png')]);
    await userEvent.upload(screen.getByLabelText('Videos (optional)'), new File(['mp4'], 'clip.mp4', { type: 'video/mp4' }));

    expect(screen.getByRole('img', { name: 'Preview of shot.png' })).toBeDefined();
    await waitFor(() => {
      expect(screen.getAllByText('Uploaded')).toHaveLength(3);
    });
    expect(description().value).toBe('Before [Image 1] [Image 2] after');
    expect(screen.getByRole('listitem', { name: 'Image 2: two.png' })).toBeDefined();
    expect(screen.getByRole('listitem', { name: 'Video 1: clip.mp4' })).toBeDefined();
    expect(prepare).toHaveBeenCalledWith({ kind: 'image', contentType: 'image/png', size: 3 });
    expect(upload.mock.calls.map((call) => call[1].name)).toEqual(['shot.png', 'two.png', 'clip.mp4']);
    await userEvent.click(screen.getByRole('button', { name: 'Report on GitHub' }));

    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]?.getAll('imageKeys')).toEqual(['reports/2026-12/k0.png', 'reports/2026-12/k1.png']);
    expect(sent[0]?.getAll('videoKeys')).toEqual(['reports/2026-12/k2.mp4']);
    expect(sent[0]?.get('description')).toBe(
      'Before [Image 1](https://w.example/media/reports/2026-12/k0.png) [Image 2](https://w.example/media/reports/2026-12/k1.png) after',
    );
    expect(sent[0]?.get('title')).toBe('Save fails');
    expect(sent[0]?.get('assignee')).toBe('sam-dev');
    expect(sent[0]?.get('targetDate')).toBe('2026-12-31');
    expect(sent[0]?.get('priority')).toBe('urgent');
    expect(sent[0]?.get('kind')).toBe('bug');
    expect([...(sent[0]?.keys() ?? [])].some((name) => name.endsWith('File'))).toBe(false);
  });

  it('BR-63: the description has formatting buttons, continues lists on Enter, and previews as rendered Markdown', async () => {
    render(<IssueReportForm repositories={repositories} limits={limits} owner={null} prepare={vi.fn<PrepareUpload>()} preview={preview} report={vi.fn<FormAction>()} />);

    await userEvent.type(description(), 'Steps');
    description().setSelectionRange(0, 5);
    await userEvent.click(screen.getByRole('button', { name: 'Bold' }));
    expect(description().value).toBe('**Steps**');
    await userEvent.type(description(), '{End}{Enter}');
    await userEvent.click(screen.getByRole('button', { name: 'Numbered list' }));
    await userEvent.type(description(), 'open app{Enter}tap save');
    expect(description().value).toBe('**Steps**\n1. open app\n2. tap save');

    await userEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(await screen.findByText('Rendered')).toBeDefined();
    expect(preview).toHaveBeenLastCalledWith('**Steps**\n1. open app\n2. tap save');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Bold' }).disabled).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Write' }));
    expect(description().hidden).toBe(false);
  });

  it('BR-64: ticks other repositories for linked parts, each with its own assignee shown once ticked (owner only)', async () => {
    const two = [...repositories, { value: 'acme/api', label: 'acme/api' }];
    const sent: FormData[] = [];
    const report: FormAction = (_state, formData) => {
      sent.push(formData);
      return Promise.resolve({ status: 'success', message: 'Opened on GitHub' });
    };
    const { unmount } = render(<IssueReportForm repositories={two} limits={limits} owner={owner} prepare={vi.fn<PrepareUpload>()} preview={preview} report={report} />);

    await userEvent.selectOptions(screen.getByLabelText('Repository'), 'acme/app');
    await userEvent.type(screen.getByLabelText('Title'), 'Book a broker');
    expect(screen.queryByLabelText('Assignee in acme/api')).toBeNull();
    await userEvent.click(screen.getByRole('checkbox', { name: 'api' }));
    await userEvent.selectOptions(screen.getByLabelText('Assignee in acme/api'), 'sam-dev');
    await userEvent.click(screen.getByRole('button', { name: 'Report on GitHub' }));

    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]?.getAll('alsoIn')).toEqual(['acme/api']);
    expect(sent[0]?.get('alsoAssignee:acme/api')).toBe('sam-dev');
    unmount();

    render(<IssueReportForm repositories={two} limits={limits} owner={null} prepare={vi.fn<PrepareUpload>()} preview={preview} report={report} />);
    await userEvent.click(screen.getByRole('checkbox', { name: 'api' }));
    expect(screen.queryByLabelText('Assignee in acme/api')).toBeNull();
  });

  it('BR-63: a member sees no assignee, date or priority, but can set the type', () => {
    render(<IssueReportForm repositories={repositories} limits={limits} owner={null} prepare={vi.fn<PrepareUpload>()} preview={preview} report={vi.fn<FormAction>()} />);

    expect(screen.queryByLabelText('Assignee (optional)')).toBeNull();
    expect(screen.queryByLabelText('Target date (optional)')).toBeNull();
    expect(screen.queryByLabelText('Priority (optional)')).toBeNull();
    expect(screen.getByLabelText('Type (optional)')).toBeDefined();
  });

  it('BR-63: refuses a file that is too large and files past the limit, and removing an image takes its link out', async () => {
    const prepare = preparing();
    render(<IssueReportForm repositories={repositories} limits={limits} owner={null} prepare={prepare} preview={preview} report={vi.fn<FormAction>()} upload={() => Promise.resolve(true)} />);

    await userEvent.upload(screen.getByLabelText('Videos (optional)'), new File(['x'.repeat(200)], 'clip.mp4', { type: 'video/mp4' }));
    expect(screen.getByText('clip.mp4 is larger than 100 bytes.')).toBeDefined();
    expect(prepare).not.toHaveBeenCalled();

    await userEvent.upload(screen.getByLabelText('Images (optional)'), [png('a.png'), png('b.png'), png('c.png')]);
    expect(screen.getByText('A report carries at most 2 images; 1 not added.')).toBeDefined();
    expect(screen.getByText('2 images attached, the most a report can carry.')).toBeDefined();
    expect(description().value).toBe('[Image 1] [Image 2]');

    await userEvent.click(screen.getByRole('button', { name: 'Remove Image 1 (a.png)' }));
    expect(screen.queryByRole('img', { name: 'Preview of a.png' })).toBeNull();
    expect(description().value).toBe('[Image 2]');
    expect(screen.getByText(/Drop images here/)).toBeDefined();

    // A new image takes a new number: [Image 2] still means b.png.
    await userEvent.upload(screen.getByLabelText('Images (optional)'), png('d.png'));
    expect(screen.getByRole('listitem', { name: 'Image 3: d.png' })).toBeDefined();
  });

  it('BR-63: a failed upload is shown on its file, blocks reporting, and can be retried', async () => {
    const report = vi.fn<FormAction>(() => Promise.resolve({ status: 'success', message: 'Opened' }));
    let works = false;
    render(
      <IssueReportForm repositories={repositories} limits={limits} owner={null} prepare={preparing()} preview={preview} report={report} upload={() => Promise.resolve(works)} />,
    );

    await userEvent.type(screen.getByLabelText('Title'), 'Crash');
    await userEvent.upload(screen.getByLabelText('Videos (optional)'), new File(['mp4'], 'clip.mp4', { type: 'video/mp4' }));
    expect(await screen.findByText('clip.mp4 could not be uploaded. Try again.')).toBeDefined();
    await userEvent.click(screen.getByRole('button', { name: 'Report on GitHub' }));
    expect(await screen.findAllByText('Retry or remove the videos that did not upload.')).not.toHaveLength(0);
    expect(report).not.toHaveBeenCalled();

    works = true;
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Uploaded')).toBeDefined();
    await userEvent.click(screen.getByRole('button', { name: 'Report on GitHub' }));
    await waitFor(() => {
      expect(report).toHaveBeenCalledTimes(1);
    });
  });

  it('BR-63: Preview shows the images as links, and a failed report gives the text back with its tokens', async () => {
    const report = vi.fn<FormAction>((_state, formData) => {
      const sent = formData.get('description');
      return Promise.resolve({ status: 'error', message: 'Please correct the highlighted fields.', fieldErrors: { title: 'Enter a title.' }, values: { description: typeof sent === 'string' ? sent : '' } });
    });
    const shown = vi.fn<PreviewMarkdown>(() => Promise.resolve('<p>ok</p>'));
    render(<IssueReportForm repositories={repositories} limits={limits} owner={null} prepare={preparing()} preview={shown} report={report} upload={() => Promise.resolve(true)} />);

    await userEvent.upload(screen.getByLabelText('Images (optional)'), png('a.png'));
    expect(await screen.findByText('Uploaded')).toBeDefined();
    await userEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(shown).toHaveBeenLastCalledWith('[Image 1](https://w.example/media/reports/2026-12/k0.png)');
    await userEvent.click(screen.getByRole('button', { name: 'Write' }));

    await userEvent.click(screen.getByRole('button', { name: 'Report on GitHub' }));
    expect(await screen.findAllByText('Enter a title.')).not.toHaveLength(0);
    expect(description().value).toBe('[Image 1]');
  });
});
