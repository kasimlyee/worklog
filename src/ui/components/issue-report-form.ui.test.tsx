import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { FormAction, MediaLimitsVM, PrepareUpload } from '#src/ui/view-models/forms.ts';
import { IssueReportForm, type Uploader } from './issue-report-form.tsx';

const repositories = [{ value: 'acme/app', label: 'acme/app' }];
const owner = { assignees: [{ value: 'sam-dev', label: 'Sam (sam-dev)' }] };
const limits: MediaLimitsVM = {
  image: { accept: ['image/png', 'image/jpeg'], maxBytes: 10, label: '10 bytes', formats: 'PNG or JPEG' },
  video: { accept: ['video/mp4'], maxBytes: 100, label: '100 bytes', formats: 'MP4' },
};

// jsdom has no object URLs for previews.
URL.createObjectURL = () => 'blob:preview';
URL.revokeObjectURL = () => undefined;

describe('report an issue form (BR-63)', () => {
  it('BR-63: previews the image, uploads it with progress, then reports with its key and the owner’s fields', async () => {
    const upload = vi.fn<Uploader>((_url, _file, onProgress) => {
      onProgress(0.5);
      return Promise.resolve(true);
    });
    const prepare = vi.fn<PrepareUpload>(() => Promise.resolve({ ok: true, key: 'reports/2026-12/k.png', uploadUrl: 'https://r2.example/put' }));
    const sent: FormData[] = [];
    const report: FormAction = (_state, formData) => {
      sent.push(formData);
      return Promise.resolve({ status: 'success', message: 'Opened on GitHub' });
    };
    render(<IssueReportForm repositories={repositories} limits={limits} owner={owner} prepare={prepare} report={report} upload={upload} />);

    await userEvent.selectOptions(screen.getByLabelText('Repository'), 'acme/app');
    await userEvent.type(screen.getByLabelText('Title'), 'Save fails');
    await userEvent.selectOptions(screen.getByLabelText('Type (optional)'), 'bug');
    await userEvent.selectOptions(screen.getByLabelText('Assignee (optional)'), 'sam-dev');
    await userEvent.type(screen.getByLabelText('Target date (optional)'), '2026-12-31');
    await userEvent.selectOptions(screen.getByLabelText('Priority (optional)'), 'urgent');
    await userEvent.upload(screen.getByLabelText('Image (optional)'), new File(['png'], 'shot.png', { type: 'image/png' }));

    expect(screen.getByRole('img', { name: 'Preview of shot.png' })).toBeDefined();
    expect(screen.getByText(/shot\.png/).textContent).toContain('(1 KB)');
    await userEvent.click(screen.getByRole('button', { name: 'Report on GitHub' }));

    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(prepare).toHaveBeenCalledWith({ kind: 'image', contentType: 'image/png', size: 3 });
    expect(upload.mock.calls[0]?.[0]).toBe('https://r2.example/put');
    expect(upload.mock.calls[0]?.[1].name).toBe('shot.png');
    expect(sent[0]?.get('imageKey')).toBe('reports/2026-12/k.png');
    expect(sent[0]?.get('title')).toBe('Save fails');
    expect(sent[0]?.get('assignee')).toBe('sam-dev');
    expect(sent[0]?.get('targetDate')).toBe('2026-12-31');
    expect(sent[0]?.get('priority')).toBe('urgent');
    expect(sent[0]?.get('kind')).toBe('bug');
    expect([...(sent[0]?.keys() ?? [])].some((name) => name.endsWith('File'))).toBe(false);
  });

  it('BR-64: ticks other repositories for linked parts, each with its own assignee shown once ticked (owner only)', async () => {
    const two = [...repositories, { value: 'acme/api', label: 'acme/api' }];
    const sent: FormData[] = [];
    const report: FormAction = (_state, formData) => {
      sent.push(formData);
      return Promise.resolve({ status: 'success', message: 'Opened on GitHub' });
    };
    const { unmount } = render(<IssueReportForm repositories={two} limits={limits} owner={owner} prepare={vi.fn<PrepareUpload>()} report={report} />);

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

    render(<IssueReportForm repositories={two} limits={limits} owner={null} prepare={vi.fn<PrepareUpload>()} report={report} />);
    await userEvent.click(screen.getByRole('checkbox', { name: 'api' }));
    expect(screen.queryByLabelText('Assignee in acme/api')).toBeNull();
  });

  it('BR-63: a member sees no assignee, date or priority, but can set the type', () => {
    render(<IssueReportForm repositories={repositories} limits={limits} owner={null} prepare={vi.fn<PrepareUpload>()} report={vi.fn<FormAction>()} />);

    expect(screen.queryByLabelText('Assignee (optional)')).toBeNull();
    expect(screen.queryByLabelText('Target date (optional)')).toBeNull();
    expect(screen.queryByLabelText('Priority (optional)')).toBeNull();
    expect(screen.getByLabelText('Type (optional)')).toBeDefined();
  });

  it('BR-63: refuses a file that is too large before uploading, and a chosen file can be removed', async () => {
    const prepare = vi.fn<PrepareUpload>();
    render(<IssueReportForm repositories={repositories} limits={limits} owner={null} prepare={prepare} report={vi.fn<FormAction>()} />);

    await userEvent.upload(screen.getByLabelText('Video (optional)'), new File(['x'.repeat(200)], 'clip.mp4', { type: 'video/mp4' }));
    expect(screen.getByText('The video is larger than 100 bytes.')).toBeDefined();

    await userEvent.upload(screen.getByLabelText('Image (optional)'), new File(['png'], 'shot.png', { type: 'image/png' }));
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(screen.queryByRole('img', { name: 'Preview of shot.png' })).toBeNull();
    expect(screen.getByText(/Drop an image here/)).toBeDefined();
    expect(prepare).not.toHaveBeenCalled();
  });

  it('BR-63: a failed upload is shown on its field and nothing is reported', async () => {
    const prepare = vi.fn<PrepareUpload>(() => Promise.resolve({ ok: true, key: 'k', uploadUrl: 'https://r2.example/put' }));
    const report = vi.fn<FormAction>(() => Promise.resolve({ status: 'idle' }));
    render(
      <IssueReportForm repositories={repositories} limits={limits} owner={null} prepare={prepare} report={report} upload={() => Promise.resolve(false)} />,
    );

    await userEvent.type(screen.getByLabelText('Title'), 'Crash');
    await userEvent.upload(screen.getByLabelText('Video (optional)'), new File(['mp4'], 'clip.mp4', { type: 'video/mp4' }));
    await userEvent.click(screen.getByRole('button', { name: 'Report on GitHub' }));

    expect(await screen.findAllByText('The video could not be uploaded. Try again.')).not.toHaveLength(0);
    expect(report).not.toHaveBeenCalled();
  });
});
