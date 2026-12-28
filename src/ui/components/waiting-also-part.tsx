'use client';

/*
 * Client Component — justified: BR-64 shows the assignee for a linked part only once a
 * repository is chosen, so the Not scheduled yet row stays one line.
 */

import { useState } from 'react';
import type { Option } from '#src/ui/view-models/common.ts';
import { useFormField } from './form.tsx';

type Props = { readonly repositories: readonly Option[]; readonly assignees: readonly Option[] };

export function WaitingAlsoPart(props: Props): React.JSX.Element {
  // A new key after each answer starts the choice afresh (or from the echoed value).
  return <AlsoPart key={useFormField('alsoRepository').key} {...props} />;
}

function AlsoPart({ repositories, assignees }: Props): React.JSX.Element {
  const repository = useFormField('alsoRepository');
  const assignee = useFormField('alsoAssignee');
  const [chosen, setChosen] = useState(typeof repository.echoed === 'string' ? repository.echoed : '');
  const error = repository.error ?? assignee.error;
  return (
    <div className="grid content-start gap-1">
      <label htmlFor={repository.id} className="text-xs text-muted xl:sr-only">
        Also open in
      </label>
      <select
        id={repository.id}
        name="alsoRepository"
        value={chosen}
        onChange={(event) => {
          setChosen(event.currentTarget.value);
        }}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={error === undefined ? undefined : repository.errorId}
      >
        <option value="">Nowhere else</option>
        {repositories.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {chosen === '' ? null : (
        <>
          <label htmlFor={assignee.id} className="sr-only">
            Assignee there
          </label>
          <select id={assignee.id} name="alsoAssignee" defaultValue={typeof assignee.echoed === 'string' ? assignee.echoed : ''}>
            <option value="">No one there</option>
            {assignees.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </>
      )}
      {error === undefined ? null : (
        <p id={repository.errorId} className="text-sm font-semibold text-danger-fg">
          {error}
        </p>
      )}
    </div>
  );
}
