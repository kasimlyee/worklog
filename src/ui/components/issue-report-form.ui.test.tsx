import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FormAction, PrepareUpload } from '#src/ui/view-models/forms.ts';
import { IssueReportForm } from './issue-report-form.tsx';

const repositories = [{ value: 'acme/app', label: 'acme/app' }];
const assignees = [{ value: 'sam-dev', label: 'Sam (sam-dev)' }];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('report an issue form (BR-63)', () => {
  it('BR-63: uploads the image to its signed URL, then reports with its key and without the file', async () => {
    const put = vi.fn(() => Promise.resolve(new Response(null, { status: 200 })));
    vi.stubGlobal('fetch', put);
    const prepare = vi.fn<PrepareUpload>(() => Promise.resolve({ ok: true, key: 'reports/2026-12/k.png', uploadUrl: 'https://r2.example/put' }));
    const sent: FormData[] = [];
    const report: FormAction = (_state, formData) => {
      sent.push(formData);
      return Promise.resolve({ status: 'success', message: 'Opened on GitHub' });
    };
    render(<IssueReportForm repositories={repositories} assignees={assignees} prepare={prepare} report={report} />);

    await userEvent.selectOptions(screen.getByLabelText('Repository'), 'acme/app');
    await userEvent.type(screen.getByLabelText('Title'), 'Save fails');
    await userEvent.selectOptions(screen.getByLabelText('Assignee (optional)'), 'sam-dev');
    await userEvent.type(screen.getByLabelText('Target date (optional)'), '2026-12-31');
    await userEvent.upload(screen.getByLabelText('Image (optional)'), new File(['png'], 'shot.png', { type: 'image/png' }));
    await userEvent.click(screen.getByRole('button', { name: 'Report on GitHub' }));

    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(prepare).toHaveBeenCalledWith({ kind: 'image', contentType: 'image/png', size: 3 });
    expect(put).toHaveBeenCalledWith('https://r2.example/put', expect.objectContaining({ method: 'PUT', headers: { 'Content-Type': 'image/png' } }));
    expect(sent[0]?.get('imageKey')).toBe('reports/2026-12/k.png');
    expect(sent[0]?.get('imageFile')).toBeNull();
    expect(sent[0]?.get('title')).toBe('Save fails');
    expect(sent[0]?.get('assignee')).toBe('sam-dev');
    expect(sent[0]?.get('targetDate')).toBe('2026-12-31');
  });

  it('BR-63: a refused file is shown on its field and nothing is reported', async () => {
    const prepare = vi.fn<PrepareUpload>(() => Promise.resolve({ ok: false, message: 'The video is larger than 100 MB.' }));
    const report = vi.fn<FormAction>(() => Promise.resolve({ status: 'idle' }));
    render(<IssueReportForm repositories={repositories} assignees={assignees} prepare={prepare} report={report} />);

    await userEvent.type(screen.getByLabelText('Title'), 'Crash');
    await userEvent.upload(screen.getByLabelText('Video (optional)'), new File(['mp4'], 'clip.mp4', { type: 'video/mp4' }));
    await userEvent.click(screen.getByRole('button', { name: 'Report on GitHub' }));

    expect(await screen.findAllByText('The video is larger than 100 MB.')).not.toHaveLength(0);
    expect(report).not.toHaveBeenCalled();
  });
});
