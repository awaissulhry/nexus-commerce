'use client'

import { Banner } from '@/design-system/components'
import { Pill } from '@/design-system/primitives'
import type { AliasGroup, ChannelScopeChannel, ChannelSheetRow } from './types'

interface AliasPublishControlProps {
  alias: AliasGroup
  rows: ChannelSheetRow[]
  channel: ChannelScopeChannel
  marketplace: string
  autoRun?: boolean
}

/** Information's saved, destination-scoped validation. Publishing is a separate workflow. */
export function AliasPublishControl({ alias, rows }: AliasPublishControlProps) {
  const selected = rows.filter(row => row.aliasId === alias.id)
  const problems = new Map<string, { label: string; message: string; count: number; error: boolean }>()
  for (const row of selected) for (const issue of row.readiness.issues) {
    const key = JSON.stringify([issue.key, issue.message, issue.severity])
    const group = problems.get(key) ?? { label: issue.label, message: issue.message, count: 0, error: issue.severity === 'error' }
    group.count += 1
    problems.set(key, group)
  }
  return <div className="nds-alias-publish">
    <Banner tone={selected.length === 0 ? 'neutral' : [...problems.values()].some(p => p.error) ? 'warning' : 'info'} title={[...problems.values()].some(p => p.error) ? 'Some fields need a value first' : 'The fields are ready'}>
      {selected.length} {selected.length === 1 ? 'row' : 'rows'} of this listing checked: the fields of this sheet only. Publish checks the rest before it sends.
    </Banner>
    {[...problems.entries()].map(([key, problem]) => <div key={key}>
      <Pill tone={problem.error ? 'danger' : 'warning'}>{problem.count} {problem.count === 1 ? 'row' : 'rows'}</Pill>{' '}
      <strong>{problem.label}</strong>: {problem.message}
    </div>)}
    {selected.length > 0 && !problems.size && <p>No field is missing or wrong.</p>}
    <p>Your changes are saved in Nexus. Nothing was sent.</p>
  </div>
}
