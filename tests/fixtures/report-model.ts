import type { ReportModel, StatusTag } from '#src/server/reports/model.ts';

const tags = (count: number): readonly StatusTag[] => Array.from({ length: count }, (_, i) => ({ tone: 'warning', label: `Label number ${String(i)}` }));

/** A model with the shapes the plan export uses: boxes, nested rows, a section's own numbers and many tags. */
export const panelledModel: ReportModel = {
  kind: 'weekly',
  projectName: 'Atlas',
  projectSlug: 'atlas',
  typeLabel: 'Week plan',
  periodLabel: 'Week of 9–13 Nov 2026',
  periodStart: '2026-11-09',
  author: 'Kasim',
  generatedLabel: '20 Nov 2026',
  note: null,
  panels: [
    { title: 'Goals', items: ['Ship login', 'Fix the crash on save'] },
    { title: 'Risks', items: ['Payment provider downtime'] },
  ],
  sections: [
    {
      title: 'By day',
      summary: [{ label: 'Items', value: 2 }],
      groups: [
        {
          title: 'Monday',
          lines: [
            {
              text: 'Ship login',
              tags: tags(8),
              detail: 'Due Mon 9 Nov',
              people: ['Ali'],
              children: [{ text: 'Wire the form', tags: [], detail: null, people: [], children: [] }],
            },
          ],
        },
      ],
    },
  ],
};
