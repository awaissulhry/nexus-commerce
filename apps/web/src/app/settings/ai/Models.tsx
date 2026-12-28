'use client'

/** AI › Models: which model answers which kind of question. A use without its own choice takes the one for all, and that one the service's own. */
import { useMemo, useState } from 'react'
import { RefreshCw, Undo2 } from 'lucide-react'
import { Banner, EmptyState, Listbox, type ListboxOption } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import { PlainList, type PlainColumn } from '../../_shared/plain-list/PlainList'
import { finds } from '../../_shared/plain-list/plainList'
import { get, seg, send, type Read } from '../../channels/_lib/api'
import { useUndo } from '../../marketing/content/_parts/useUndo'
import { partStyles as p } from '../_parts/Lines'
import { serviceWord } from './aiModel'
import { NotRead } from './parts'
import c from './ai.module.css'

interface Model { provider: string; id: string; displayName: string; inputPer1M: number; outputPer1M: number; costEstimated: boolean; isDefault: boolean }
export interface Catalog { killSwitch: boolean; providers: Array<{ provider: string; configured: boolean; models: Model[]; error?: string }> }
interface Choice { provider: string; model: string }
interface Use { key: string; label: string; description: string; lockedProvider?: string | null; override: Choice | null; effective: Choice | null }
export interface Prefs { killSwitch: boolean; global: Choice | null; features: Use[] }

const ALL = '__global__', DEFAULT = '__default__', valueOf = (one: Choice | null): string => (one ? `${one.provider}:${one.model}` : DEFAULT)
const price = (m: Model) => `$${m.inputPer1M} read, $${m.outputPer1M} written${m.costEstimated ? ' (a guess)' : ''}`

export function Models({ catalog, prefs }: { catalog: Read<Catalog>; prefs: Read<Prefs> }) {
  const { done, failed } = useUndo(false), [saving, setSaving] = useState<string | null>(null), [asking, setAsking] = useState(false), [search, setSearch] = useState('')
  const ready = useMemo(() => (catalog.data?.providers ?? []).filter((one) => one.configured && one.models.length), [catalog.data]), byId = useMemo(() => new Map(ready.flatMap((one) => one.models.map((m): [string, typeof m] => [`${m.provider}:${m.id}`, m]))), [ready])
  const all = prefs.data?.features ?? null, missing = (catalog.data?.providers ?? []).filter((one) => !one.configured)
  const put = (key: string, value: string) => (value === DEFAULT ? send<Prefs>('DELETE', `/ai/feature-prefs/${seg(key)}`) : send<Prefs>('PUT', `/ai/feature-prefs/${seg(key)}`, { provider: value.slice(0, value.indexOf(':')), model: value.slice(value.indexOf(':') + 1) }))
  const choose = async (key: string, label: string, value: string, before: string) => {
    if (value === before) return
    setSaving(key)
    const answer = await put(key, value)
    setSaving(null)
    if (answer.error !== null) { failed(answer.error); return }
    prefs.set(() => answer.data)
    done(`${label}: saved. It counts from the next question.`, async () => { const back = await put(key, before); if (back.data) prefs.set(() => back.data); return back.error })
  }
  const ask = async () => { setAsking(true); const { data, error } = await get<Catalog>('/ai/models?refresh=1'); setAsking(false); if (data) { catalog.set(() => data); done('The list of models is new.') } else failed(error) }
  const options = (own: Choice | null): ListboxOption[] => [
    { value: DEFAULT, label: 'No choice of its own' }, ...(own && !byId.has(valueOf(own)) ? [{ value: valueOf(own), label: `${own.model} (not offered any more)` }] : []),
    ...ready.flatMap((one) => one.models.map((m) => ({ value: `${m.provider}:${m.id}`, label: m.displayName, group: serviceWord(one.provider) }))),
  ]
  const columns = useMemo<PlainColumn<Use>[]>(() => [
    { id: 'use', head: 'What for', grow: 1.6, min: 240, phone: 'title', draw: (u) => <span className={p.name}><b>{u.label}</b><span className={`${p.sub} ${c.cut}`} title={u.description}>{u.description}</span></span> },
    { id: 'model', head: 'Model', width: 270, draw: (u) => (u.lockedProvider ? <span className={p.sub}>Only {serviceWord(u.lockedProvider)}</span> : <Listbox size="sm" width={240} ariaLabel={`Model for ${u.label}`} value={valueOf(u.override)} disabled={saving !== null} searchable onChange={(value) => void choose(u.key, u.label, value, valueOf(u.override))} options={options(u.override)} />) },
    { id: 'now', head: 'Answers now', grow: 1, min: 170, draw: (u) => (u.effective ? byId.get(valueOf(u.effective))?.displayName ?? <span className={p.mono}>{u.effective.model}</span> : <span className={p.warn}>No model</span>) },
    { id: 'price', head: 'Price for 1 million tokens', grow: 1, min: 190, by: (u) => (u.effective ? byId.get(valueOf(u.effective))?.outputPer1M ?? null : null), draw: (u) => { const m = u.effective && byId.get(valueOf(u.effective)); return m ? price(m) : <span className={p.quiet}>—</span> } },
    { id: 'back', head: '', width: 56, phone: 'footer', draw: (u) => (u.override && !u.lockedProvider ? <Button size="sm" variant="quiet" className="icon" aria-label={`${u.label}: take the choice away`} title="Take the choice away" heldReason={saving ? 'Saving…' : null} onClick={() => void choose(u.key, u.label, DEFAULT, valueOf(u.override))}><Undo2 size={13} aria-hidden /></Button> : null) },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [byId, saving, ready])
  const problem = prefs.error && !all ? prefs.error : null
  if (catalog.data && !ready.length) return <EmptyState title="No AI service is connected" description="The person who runs Nexus sets a key on the server. Then the models stand here." />
  return (
    <div id="set-models" className={c.stack}>
      {(prefs.data?.killSwitch || catalog.data?.killSwitch) && <Banner tone="warning" title="AI is switched off">You can choose now. It counts when AI is on again.</Banner>}
      <NotRead what="The models" read={catalog} />
      {missing.map((one) => <Banner key={one.provider} tone="info">{serviceWord(one.provider)} has no key on the server yet. With one, its models stand here too.</Banner>)}
      {catalog.data?.providers.filter((one) => one.configured && one.error).map((one) => <Banner key={one.provider} tone="warning" title={`${serviceWord(one.provider)} did not send its list`}>{one.error}</Banner>)}
      <PlainList label="Models" noun={['use of AI', 'uses of AI']} rows={problem ? [] : all && all.filter((one) => finds(search, one.label, one.description))} of={all?.length} rowId={(u) => u.key} columns={columns}
        empty={problem ? <EmptyState title="The choices could not be read" description={problem} action={<Button size="sm" onClick={() => void prefs.reload()}>Try again</Button>} /> : <EmptyState title="Nothing found" action={<Button size="sm" onClick={() => setSearch('')}>Show all</Button>} />}
        search={<Input type="search" size="sm" aria-label="Find a use of AI" placeholder="Find a use of AI" value={search} onChange={(e) => setSearch(e.target.value)} />}
        chips={<span className={c.all}><b>For all others</b><Listbox size="sm" width={240} ariaLabel="Model for all uses without their own" value={valueOf(prefs.data?.global ?? null)} disabled={saving !== null || !prefs.data} searchable onChange={(value) => void choose(ALL, 'For all others', value, valueOf(prefs.data?.global ?? null))} options={options(prefs.data?.global ?? null)} /></span>}
        tools={<Button size="sm" heldReason={asking ? 'Asking the services…' : null} onClick={() => void ask()}><RefreshCw size={13} aria-hidden /> Ask for new models</Button>} />
    </div>
  )
}
