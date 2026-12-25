'use client'

/**
 * Settings › AI in six parts, each with its own address (`?part=voices`; "Find a setting" uses `?find=`). Each part reads what it needs by
 * itself, so one read that fails never empties the others. New build of 25 December 2026; before, a failed read looked like "no AI at all".
 */
import { FilterChip } from '@/design-system/primitives'
import ListingPresetsClient, { type WizardTemplateRow } from '@/app/channels/listing-presets/ListingPresetsClient'
import { usePathname, useRouter, useSearchParams } from '@/lib/workspaces/navigation'
import { Skeleton } from '@/design-system/primitives'
import { useRead } from '../../channels/_lib/api'
import { Agents } from './Agents'
import { Models, type Catalog, type Prefs } from './Models'
import { NotRead } from './parts'
import { Prompts } from './Prompts'
import { Spend } from './Spend'
import { Voices } from './Voices'
import c from './ai.module.css'

const PARTS = [['spend', 'Spend'], ['models', 'Models'], ['prompts', 'Prompts'], ['voices', 'Voices'], ['agents', 'Agents'], ['presets', 'Listing presets']] as const
const partOf = (value: string | null) => PARTS.find(([id]) => id === value)?.[0] ?? null
const NO_NAMES: Prefs['features'] = []

export function AiPage() {
  const params = useSearchParams(), router = useRouter(), pathname = usePathname(), part = partOf(params.get('part')) ?? partOf(params.get('find')) ?? 'spend'
  // The names of the uses stand in the choices of the models; Spend shows them too.
  const prefs = useRead<Prefs>('/ai/feature-prefs'), catalog = useRead<Catalog>(part === 'models' ? '/ai/models' : null)
  return (
    <div className={c.stack}>
      <div className={c.chips} role="group" aria-label="Part of AI">{PARTS.map(([id, label]) => <FilterChip key={id} pressed={part === id} onClick={() => router.replace(`${pathname}?part=${id}`, { scroll: false })}>{label}</FilterChip>)}</div>
      {part === 'spend' && <Spend names={prefs.data?.features ?? NO_NAMES} />}
      {part === 'models' && <Models catalog={catalog} prefs={prefs} />}
      {part === 'prompts' && <Prompts />}
      {part === 'voices' && <Voices />}
      {part === 'agents' && <Agents />}
      {part === 'presets' && <Presets />}
    </div>
  )
}
function Presets() {
  const read = useRead<{ rows: WizardTemplateRow[] }>('/wizard-templates')
  if (!read.data) return read.error ? <NotRead what="The presets" read={read} /> : <Skeleton height={240} />
  return <ListingPresetsClient initialRows={read.data.rows ?? []} />
}
