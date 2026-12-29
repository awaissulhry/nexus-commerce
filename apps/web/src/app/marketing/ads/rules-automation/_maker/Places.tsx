'use client'

/** Harvest and negative rules work with ad groups: where Nexus looks for searches, and what it makes (or blocks) where. */
import { useMemo, useState, type ReactNode } from 'react'
import { AlertTriangle, ArrowRight, Check, ChevronRight, MousePointerClick, Plus, RotateCw, Search, Trash2, WandSparkles, X } from 'lucide-react'
import type { RuleAdGroup, RuleMakerPlaces } from '@nexus/shared/ads-rule-maker'
import { EmptyState, Modal, PressableRow, Tabs } from '@/design-system/components'
import { Badge, Button, Checkbox, Input, Select, Tag, ToolbarButton } from '@/design-system/primitives'
import { MARKET_NAME } from '../../_shell/adsMarkets'
import { Line, focusSoon, kindsOf } from './bits'
import { makes, newKey, type DraftGroup, type DraftPath, type MatchKey, type RuleDraft } from './draft'
import { addedGroup, known, pathName, suggest } from './groups'
import { plural } from './kinds'
import { pathGap } from './problems'

const KINDS: Array<{ k: MatchKey; w: string }> = [{ k: 'E', w: 'Exact' }, { k: 'P', w: 'Phrase' }, { k: 'product', w: 'Product' }]
/** Ticks that are closed now, and the sentence that says why. */
export interface Held { kinds: MatchKey[]; why: string }
const STATE: Record<string, string> = { ENABLED: 'Enabled', PAUSED: 'Paused', ARCHIVED: 'Archived' }
const stateSaid = (s: string) => STATE[s.toUpperCase()] ?? s

function Row({ g, neg, held, readOnly, onChange, onRemove }: { g: DraftGroup; neg: boolean; held: Held | null; readOnly?: boolean; onChange: (u: Partial<DraftGroup>) => void; onRemove: () => void }) {
  const where = [g.name, g.campaignName ?? 'its campaign'].filter(Boolean).join(', ')
  return (
    <li className="ads-r-ag">
      <span className="who"><b><span className="nm">{g.name}</span>{g.status.toUpperCase() !== 'ENABLED' && <Tag tone="warning">{stateSaid(g.status)}</Tag>}{g.paused && <Tag>Path stopped</Tag>}</b><em>{g.campaignName ?? 'Campaign not in the rule’s own list'}</em></span>
      <Checkbox checked={g.look} disabled={readOnly} onChange={(e) => onChange({ look: e.target.checked })} aria-label={`Look for searches in ${where}`} label="Look here" />
      {KINDS.map(({ k, w }) => {
        // A harvest cannot make product targets yet: a stored tick can be taken away, not set.
        const no = readOnly || held?.kinds.includes(k) || (k === 'product' && !neg && !g.types.product)
        return <Checkbox key={k} checked={g.types[k]} disabled={no} onChange={(e) => onChange({ types: { ...g.types, [k]: e.target.checked } })} aria-label={`${neg ? 'Block' : 'Make'} as ${w.toLowerCase()} in ${where}${no ? ' (not possible now)' : ''}`} label={w} />
      })}
      {readOnly ? <span /> : <ToolbarButton size="sm" icon={<X size={14} />} label={`Remove ${where}`} onClick={onRemove} />}
    </li>
  )
}

function Groups({ d, path, held, readOnly, onPath, onAdd }: { d: RuleDraft; path: DraftPath; held: Held | null; readOnly?: boolean; onPath: (p: DraftPath) => void; onAdd: () => void }) {
  const [all, setAll] = useState(false)
  const neg = d.kind === 'negative-targeting', many = path.groups.length > 8, shown = many && !all ? path.groups.slice(0, 6) : path.groups, gap = pathGap(d, path.groups)
  return (
    <div className="ads-r-ags">
      {path.groups.length > 0 && <div className="ads-r-ag head" aria-hidden><span>Ad group</span><span>Look here</span>{KINDS.map((x) => <span key={x.k}>{x.w}</span>)}<span /></div>}
      <ul>{shown.map((g) => <Row key={g.id} g={g} neg={neg} held={held} readOnly={readOnly} onChange={(u) => onPath({ ...path, groups: path.groups.map((x) => (x.id === g.id ? { ...x, ...u } : x)) })} onRemove={() => { onPath({ ...path, groups: path.groups.filter((x) => x.id !== g.id) }); focusSoon(`add-groups-${path.key}`) }} />)}</ul>
      <div className="ft">
        {!readOnly && <Button size="sm" id={`add-groups-${path.key}`} onClick={onAdd}><Plus size={13} aria-hidden /> Add ad groups</Button>}
        {many && <Button size="sm" variant="quiet" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show ${path.groups.length - 6} more`}</Button>}
        {gap && <span className="ads-r-line warn"><AlertTriangle size={14} aria-hidden /><span>{gap}</span></span>}
      </div>
    </div>
  )
}

export interface PlacesProps {
  d: RuleDraft
  places: RuleMakerPlaces | null
  read: 'reading' | 'ready' | 'notRead'
  onRetry: () => void
  onPaths: (paths: DraftPath[]) => void
  held: Held | null
  /** The path whose picker is open. */
  picking: number | null
  onPicking: (key: number | null) => void
  readOnly?: boolean
}
/** "From where to where" (a harvest: one or more paths) or "Where to look and block" (a negative rule: one list). */
export function Places({ d, places, read, onRetry, onPaths, held, picking, onPicking, readOnly }: PlacesProps) {
  const neg = d.kind === 'negative-targeting', paths = d.paths, [open, setOpen] = useState<number | null>(paths[0]?.key ?? null), [said, setSaid] = useState('')
  const put = (p: DraftPath) => onPaths(paths.map((x) => (x.key === p.key ? p : x))), target = paths.find((p) => p.key === picking), some = paths.some((p) => p.groups.length)
  const goes = (p: DraftPath): ReactNode => {
    const to = p.groups.filter(makes), n = p.groups.filter((g) => g.look).length
    return <span className="go">{plural(n, 'place')} <ArrowRight size={13} aria-label="to" />{to.length ? <><strong>{kindsOf(to).join(' and ')}</strong> in {to.length === 1 ? to[0].campaignName ?? to[0].name : plural(to.length, 'ad group')}</> : 'nowhere yet'}</span>
  }
  const make = () => {
    if (!places) return
    const s = suggest(d.kind, places, d.market)
    if (!s.used) { setSaid(neg ? 'Nexus finds no broad, phrase or automatic ad group here. Add ad groups by hand.' : 'Nexus finds no product line with an exact ad group beside its broad, phrase or automatic ones. Add ad groups by hand.'); return }
    onPaths(s.paths); setOpen(s.paths[0].key)
    setSaid(s.used < s.of ? `${s.used} of ${s.of} product lines, the ones with the most spend. Add others by hand.` : `All ${plural(s.of, 'product line')} that have ${neg ? 'broad, phrase or automatic ads' : 'both ends'}.`)
  }
  return (
    <div className="ads-map">
      <div className="ads-row ads-r-head">
        <b>{neg ? 'Where to look and block' : 'From where to where'}</b>
        <span className="ads-sub ads-grow">{neg ? 'Nexus reads the searches of these ad groups, one ad group at a time.' : 'Nexus finds a search in one place and makes the keyword in another. Each ad group is counted alone.'}</span>
        {!readOnly && <Button size="sm" className="ads-r-suggest" heldReason={read === 'ready' ? null : read === 'notRead' ? 'Your ad groups could not be read' : 'Nexus reads your ad groups'} onClick={make}><WandSparkles size={13} aria-hidden /> {some ? 'Suggest again' : 'Suggest'}</Button>}
      </div>
      {read === 'notRead' && <p className="ads-r-line warn"><AlertTriangle size={14} aria-hidden /><span>Your ad groups could not be read. What is in the rule is safe. <Button size="xs" onClick={onRetry}>Read again</Button></span></p>}
      {said && <Line>{said}</Line>}
      {held && <Line>{held.why}</Line>}
      <div className="ads-r-paths">
        {neg ? <Groups d={d} path={paths[0]} held={held} readOnly={readOnly} onPath={put} onAdd={() => onPicking(paths[0].key)} />
          : paths.map((p, i) => {
            const name = pathName(p, i, places), here = open === p.key
            return (
              <div className="ads-r-path" key={p.key} data-open={here}>
                <PressableRow className="ph" leading={<ChevronRight size={15} />} label={name} expanded={here} onClick={() => setOpen(here ? null : p.key)}
                  actions={paths.length > 1 && !readOnly ? <ToolbarButton size="sm" tone="danger" icon={<Trash2 size={14} />} label={`Remove the path ${name}`} onClick={() => { onPaths(paths.filter((x) => x.key !== p.key)); focusSoon('add-path') }} /> : undefined}>{goes(p)}</PressableRow>
                {here && <Groups d={d} path={p} held={held} readOnly={readOnly} onPath={put} onAdd={() => onPicking(p.key)} />}
              </div>
            )
          })}
      </div>
      {!neg && <div className="ads-row">{!readOnly && <Button size="sm" id="add-path" onClick={() => { const key = newKey(); onPaths([...paths, { key, groups: [] }]); setOpen(key); onPicking(key) }}><Plus size={13} aria-hidden /> Add a path</Button>}<Line>Nexus cannot make product targets yet. Exact and phrase work.</Line></div>}
      {target && <AdGroupPicker d={d} title={neg ? 'Ad groups to look in' : `Ad groups for ${target.groups.length ? pathName(target, paths.indexOf(target), places) : 'the new path'}`} places={places} read={read} onRetry={onRetry} used={target.groups} onClose={() => onPicking(null)} onDone={(groups) => { put({ ...target, groups }); onPicking(null) }} />}
    </div>
  )
}

const STATES = ['Enabled', 'Paused', 'Archived', 'All']
type Tab = 'groups' | 'campaigns' | 'portfolios' | 'products'
interface Shown { id: string; name: string; sub: string; items: RuleAdGroup[] }
const PROGRAM = { SP: 'sp', SB: 'sb', SD: 'sd' } as const
/** How many lines are drawn at once: a business has thousands of ad groups. */
const AT_ONCE = 200

/** The same two panels as the picker of campaigns, for ad groups: four ways to find them, two states, add one, a group or all. */
function AdGroupPicker({ d, title, places, read, onRetry, used, onClose, onDone }: { d: RuleDraft; title: string; places: RuleMakerPlaces | null; read: PlacesProps['read']; onRetry: () => void; used: DraftGroup[]; onClose: () => void; onDone: (g: DraftGroup[]) => void }) {
  const [mine, setMine] = useState(used), [tab, setTab] = useState<Tab>('groups'), [q, setQ] = useState(''), [cs, setCs] = useState('Enabled'), [gs, setGs] = useState('Enabled'), [most, setMost] = useState(AT_ONCE)
  const k = useMemo(() => known(places), [places]), on = useMemo(() => new Set(mine.map((g) => g.id)), [mine]), market = d.market
  const words = q.trim().toLowerCase(), camp = (g: RuleAdGroup) => k.campaigns.get(g.campaignId)
  const list = useMemo(() => (places?.adGroups ?? []).filter((g) => {
    const c = k.campaigns.get(g.campaignId)
    return c && (!market || c.market === market) && (cs === 'All' || stateSaid(c.status) === cs) && (gs === 'All' || stateSaid(g.status) === gs) && (tab === 'products' || !words || `${g.name} ${c.name}`.toLowerCase().includes(words))
  }), [places, k, market, cs, gs, tab, words])
  const groups = useMemo((): Shown[] | null => {
    if (tab === 'groups' || !places) return null
    const by = new Map<string, RuleAdGroup[]>(), byCamp = new Map<string, RuleAdGroup[]>()
    for (const g of list) byCamp.set(g.campaignId, [...(byCamp.get(g.campaignId) ?? []), g])
    if (tab === 'products') return places.products.filter((p) => !words || `${p.name} ${p.sku}`.toLowerCase().includes(words)).map((p) => ({ id: p.id, name: p.name, sub: p.sku, items: p.campaignIds.flatMap((id) => byCamp.get(id) ?? []) })).filter((g) => g.items.length)
    if (tab === 'campaigns') return [...byCamp].map(([id, items]) => ({ id, name: k.campaigns.get(id)?.name ?? id, sub: '', items })).sort((a, b) => a.name.localeCompare(b.name))
    for (const g of list) { const id = k.campaigns.get(g.campaignId)?.portfolioId ?? ''; by.set(id, [...(by.get(id) ?? []), g]) }
    const names = new Map(places.portfolios.map((p) => [p.id, p.name]))
    return [...by].map(([id, items]) => ({ id: id || 'none', name: id ? names.get(id) ?? `Portfolio ${id}` : 'No portfolio', sub: '', items })).sort((a, b) => Number(a.id === 'none') - Number(b.id === 'none') || a.name.localeCompare(b.name))
  }, [tab, places, list, words, k])
  const shown = groups ? groups.flatMap((g) => g.items) : list
  const fresh = (gs2: readonly RuleAdGroup[]) => { const seen = new Set<string>(); return gs2.filter((g) => !on.has(g.id) && !seen.has(g.id) && !!seen.add(g.id)) }
  const add = (gs2: readonly RuleAdGroup[]) => setMine((m) => { const have = new Set(m.map((g) => g.id)); return [...m, ...gs2.filter((g) => !have.has(g.id) && !!have.add(g.id)).map((g) => addedGroup(d.kind, g, camp(g)))] })
  const left = fresh(shown).length
  let room = most
  const line = (g: RuleAdGroup) => <Item key={g.id} program={camp(g)?.program} name={g.name} campaign={camp(g)?.name ?? ''} state={stateSaid(g.status) !== 'Enabled' ? stateSaid(g.status) : stateSaid(camp(g)?.status ?? '') === 'Paused' ? 'Campaign paused' : null} action={on.has(g.id) ? <span className="added"><Check size={13} aria-hidden /> Added</span> : <Button size="xs" onClick={() => add([g])} aria-label={`Add ${g.name}, ${camp(g)?.name ?? ''}`}><Plus size={12} aria-hidden /> Add</Button>} />
  return (
    <Modal open onClose={onClose} size="xxl" title={title} subtitle={`${market ? `${MARKET_NAME[market] ?? market} only` : 'All markets'}. You set “Look here”, Exact and Phrase after this, on the page.`}
      footer={<><Button onClick={onClose}>Cancel</Button><span className="ads-grow" /><Button variant="primary" heldReason={mine.length || used.length ? null : 'Add an ad group first'} onClick={() => onDone(mine)}>Use {plural(mine.length, 'ad group')}</Button></>}>
      <div className="ads-pick-room"><div className="ads-pick ads-r-agpick">
        <div className="ads-pick-l">
          <Tabs ariaLabel="Find ad groups by" size="md" overflow="scroll" tabs={[{ id: 'groups', label: 'Ad groups', count: read === 'ready' ? list.length : undefined }, { id: 'campaigns', label: 'Campaigns' }, { id: 'portfolios', label: 'Portfolios' }, { id: 'products', label: 'Products' }]} active={tab} onChange={(t) => { setTab(t as Tab); setMost(AT_ONCE) }} />
          <div className="ads-pick-tools"><Input size="sm" type="search" leadingIcon={<Search size={14} />} aria-label={tab === 'products' ? 'Search a product or SKU' : 'Search ad groups or campaigns'} placeholder={tab === 'products' ? 'Search a product or SKU' : 'Search ad groups or campaigns'} value={q} onChange={(e) => { setQ(e.target.value); setMost(AT_ONCE) }} /><Button size="sm" heldReason={left ? null : 'Nothing more to add here'} onClick={() => add(shown)}>Add all{left ? ` ${left}` : ''}</Button></div>
          <div className="ads-pick-tools ads-r-states"><label>Campaign <Select size="xs" aria-label="State of the campaign" value={cs} onChange={(e) => setCs(e.target.value)}>{STATES.map((s) => <option key={s}>{s}</option>)}</Select></label><label>Ad group <Select size="xs" aria-label="State of the ad group" value={gs} onChange={(e) => setGs(e.target.value)}>{STATES.map((s) => <option key={s}>{s}</option>)}</Select></label></div>
          <ul className="ads-pick-list ads-r-tall" data-lines={read === 'ready' && shown.length ? '' : undefined} aria-label="Ad groups to add" aria-busy={read === 'reading'}>
            {read === 'reading' ? <li className="ads-pick-fill"><EmptyState icon={<RotateCw size={20} />} title="Reading your ad groups" description="This takes a few seconds." /></li>
              : read === 'notRead' ? <li className="ads-pick-fill"><EmptyState icon={<RotateCw size={20} />} title="The ad groups could not be read" description="What you added is safe." action={<Button size="sm" onClick={onRetry}>Read again</Button>} /></li>
              : !shown.length ? <li className="ads-pick-fill"><EmptyState icon={<Search size={20} />} title={words ? `Nothing with “${q.trim()}”` : 'No ad group here'} description="Look also in paused ones, or clear the search." action={<Button size="sm" onClick={() => { setQ(''); setCs('All'); setGs('All') }}>Show all</Button>} /></li>
              : groups ? groups.map((g) => { if (room <= 0) return null; const items = g.items.slice(0, room); room -= items.length; return (
                <li key={g.id} className="ads-pick-group"><div className="gh"><b>{g.name}</b><span>{g.sub && `${g.sub} · `}{plural(g.items.length, 'ad group')}</span>{fresh(g.items).length ? <Button size="xs" onClick={() => add(g.items)} aria-label={`Add ${fresh(g.items).length} of ${g.name}`}><Plus size={12} aria-hidden /> Add {fresh(g.items).length}</Button> : <i className="all"><Check size={13} aria-hidden /> All added</i>}</div><ul>{items.map(line)}</ul></li>) })
              : list.slice(0, most).map(line)}
            {read === 'ready' && shown.length > most && <li className="ads-r-more"><Button size="sm" onClick={() => setMost((n) => n + AT_ONCE)}>Show {Math.min(AT_ONCE, shown.length - most)} more of {shown.length}</Button></li>}
          </ul>
        </div>
        <div className="ads-pick-r">
          <div className="rh"><b>{plural(mine.length, 'ad group')} added</b>{mine.length > 0 && <Button size="xs" variant="quiet" onClick={() => setMine([])}><Trash2 size={12} aria-hidden /> Remove all</Button>}</div>
          <ul className="ads-pick-list ads-r-tall more" data-lines={mine.length ? '' : undefined} aria-label="Added ad groups">
            {mine.length ? mine.map((g) => <Item key={g.id} program={(g.adProduct as 'SP') ?? undefined} name={g.name} campaign={g.campaignName ?? ''} state={stateSaid(g.status) !== 'Enabled' ? stateSaid(g.status) : null} action={<ToolbarButton size="sm" icon={<X size={14} />} label={`Remove ${g.name}`} onClick={() => setMine(mine.filter((x) => x.id !== g.id))} />} />)
              : <li className="ads-pick-fill"><EmptyState icon={<MousePointerClick size={20} />} title="Nothing added yet" description="Press Add in the list." /></li>}
          </ul>
        </div>
      </div></div>
    </Modal>
  )
}
function Item({ program, name, campaign, state, action }: { program?: string; name: string; campaign: string; state: string | null; action: ReactNode }) {
  const p = PROGRAM[(program ?? '') as keyof typeof PROGRAM]
  return <li className="ads-pick-row"><Badge program={p ?? 'sp'}>{program || 'SP'}</Badge><span className="nm ads-two-line" title={`${name}, ${campaign}`}><b>{name}</b><em>{campaign}</em></span>{state && <Tag tone="warning">{state}</Tag>}<span className="do">{action}</span></li>
}
