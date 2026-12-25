'use client'

/**
 * The picker of campaigns in two halves: at the left all of them, by portfolio or by product; at the right what is added.
 * It only picks: the page around it says what happens with a pick.
 *
 *   pool      the campaigns that can be added at all (the page reads them once).
 *   out       added campaigns this page cannot use, each with why: they stand first at the right, with one button to take
 *             them out.
 */
import { useMemo, useState, type ReactNode } from 'react'
import { Check, MousePointerClick, Plus, RotateCw, Search, Trash2, X } from 'lucide-react'
import { Banner, EmptyState, Pagination, Tabs } from '@/design-system/components'
import { Badge, Button, Input, SegmentedControl, Select, Tag, ToolbarButton } from '@/design-system/primitives'
import './parts.css'

export interface PickCampaign {
  id: string; name: string; market: string | null
  /** 'sp' | 'sb' | 'sd' | 'ebay' */
  program: 'sp' | 'sb' | 'sd' | 'ebay'
  status: 'enabled' | 'paused' | 'archived' | 'other'
  /** "Auto" | "Manual" | ''. */
  targeting: string
  portfolioId: string | null
  /** "€412 · ACoS 24%", or '' when it was not read. */
  numbers: string
}
export interface PickGroup { id: string; name: string; sub?: string; campaignIds: readonly string[] }
export interface CampaignPickerProps {
  pool: readonly PickCampaign[]
  portfolios: readonly { id: string; name: string }[]
  products: readonly PickGroup[]
  picked: readonly string[]
  onPicked: (ids: string[]) => void
  read?: 'loading' | 'error'
  onRetry?: () => void
  /** Under the left list. */
  note: string
  out?: readonly { id: string; why: string }[]
  /** The page around it says which ones, with its own button: no second line here, and the left does not offer them. */
  outSaid?: boolean
  /** Added campaigns that cannot be taken out one by one, and why: the page would put them back at once. */
  stays?: { ids: readonly string[]; why: string }
  height?: number
}
type Tab = 'all' | 'portfolios' | 'products'
const PROGRAM = { sp: 'SP', sb: 'SB', sd: 'SD' } as const

function Row({ c, short, children }: { c: PickCampaign; short?: boolean; children: ReactNode }) {
  return (
    <li className="ads-pick-row">
      {c.program === 'ebay' ? <Tag>eBay</Tag> : <Badge program={c.program}>{PROGRAM[c.program]}</Badge>}
      <span className="nm" title={c.name}>{c.name}</span>
      {c.status === 'paused' && <Tag tone="warning">Paused</Tag>}
      {c.targeting && <span className="kind" title={c.targeting === 'Auto' ? 'Amazon picks the searches' : 'You pick the keywords'}>{c.targeting}</span>}
      {!short && c.numbers && <span className="mt">{c.numbers}</span>}
      <span className="do">{children}</span>
    </li>
  )
}
const many = (n: number) => `${n} ${n === 1 ? 'campaign' : 'campaigns'}`

export function CampaignPicker({ pool, portfolios, products, picked, onPicked, read, onRetry, note, out = [], outSaid, stays, height = 320 }: CampaignPickerProps) {
  const [tab, setTab] = useState<Tab>('all')
  const [q, setQ] = useState(''), [status, setStatus] = useState('all'), [per, setPer] = useState(50), [page, setPage] = useState(1)
  const words = q.trim().toLowerCase(), on = useMemo(() => new Set(picked), [picked]), why = useMemo(() => new Map(out.map((o) => [o.id, o.why])), [out])
  const byId = useMemo(() => new Map(pool.map((c) => [c.id, c])), [pool])
  const list = useMemo(() => pool.filter((c) => !(outSaid && why.has(c.id)) && (status === 'all' ? c.status !== 'archived' : c.status === status) && (tab === 'products' || !words || c.name.toLowerCase().includes(words))), [pool, status, words, tab, why, outSaid])

  const groups = useMemo((): Array<{ id: string; name: string; sub: string; items: PickCampaign[] }> | null => {
    if (tab === 'all') return null
    if (tab === 'portfolios') {
      const name = new Map(portfolios.map((p) => [p.id, p.name])), by = new Map<string, PickCampaign[]>()
      for (const c of list) by.set(c.portfolioId ?? '', [...(by.get(c.portfolioId ?? '') ?? []), c])
      return [...by].map(([id, items]) => ({ id: id || 'none', name: id ? name.get(id) ?? `Portfolio ${id}` : 'No portfolio', sub: '', items })).sort((a, b) => Number(a.id === 'none') - Number(b.id === 'none') || a.name.localeCompare(b.name))
    }
    const here = new Set(list.map((c) => c.id))
    return products.filter((p) => !words || `${p.name} ${p.sub ?? ''}`.toLowerCase().includes(words)).map((p) => ({ id: p.id, name: p.name, sub: p.sub ?? '', items: p.campaignIds.flatMap((id) => (here.has(id) ? byId.get(id)! : [])) })).filter((g) => g.items.length > 0)
  }, [tab, list, portfolios, products, words, byId])

  const fresh = (cs: readonly PickCampaign[]) => cs.filter((c) => !on.has(c.id)).map((c) => c.id)
  const add = (ids: readonly string[]) => onPicked([...new Set([...picked, ...ids])])
  const fixed = new Set(stays?.ids), free = picked.filter((id) => !fixed.has(id))
  const drop = (id: string) => onPicked(picked.filter((x) => x !== id))
  const find = (v: string) => { setQ(v); setPage(1) }
  const shown = groups ? groups.flatMap((g) => g.items) : list
  const pages = Math.max(1, Math.ceil(list.length / per)), at = Math.min(page, pages)
  // An added campaign that is no longer in the list (archived, or its account is gone) still stands at the right.
  const added = picked.map((id) => byId.get(id) ?? { id, name: 'A campaign that is not in the list any more', market: null, program: 'sp' as const, status: 'other' as const, targeting: '', portfolioId: null, numbers: '' })
    .sort((a, b) => Number(why.has(b.id)) - Number(why.has(a.id)))
  const button = (c: PickCampaign) => (on.has(c.id) ? <span className="added"><Check size={13} aria-hidden /> Added</span> : <Button size="xs" onClick={() => add([c.id])} aria-label={`Add ${c.name}`}><Plus size={12} aria-hidden /> Add</Button>)

  const left = read === 'loading' ? <EmptyState icon={<RotateCw size={20} />} title="Reading your campaigns" description="This takes a few seconds." />
    : read === 'error' ? <EmptyState icon={<RotateCw size={20} />} title="The campaigns could not be read" description="What you added is safe." action={<Button size="sm" onClick={onRetry}>Read again</Button>} />
    : !shown.length ? <EmptyState icon={<Search size={20} />} title={words ? `No ${tab === 'products' ? 'product' : 'campaign'} with “${q.trim()}”` : status === 'paused' ? 'No paused campaign' : 'No campaign here'} description={status === 'all' ? undefined : `You see only ${status} campaigns.`} action={words || status !== 'all' ? <Button size="sm" onClick={() => { find(''); setStatus('all') }}>Show all</Button> : undefined} />
    : null
  return (
    <>
      {out.length > 0 && !outSaid && <Banner tone="warning" title={`${out.length} of ${many(picked.length)} cannot be in this`} action={<Button size="sm" onClick={() => onPicked(picked.filter((id) => !why.has(id)))}>Take out {out.length}</Button>}>{[...new Set(out.map((o) => o.why))].join('. ')}.</Banner>}
      <div className="ads-pick-room"><div className="ads-pick">
        <div className="ads-pick-l">
          <Tabs ariaLabel="Pick from" size="md" overflow="scroll" tabs={[{ id: 'all', label: 'All campaigns', count: read ? undefined : pool.filter((c) => c.status !== 'archived' && !(outSaid && why.has(c.id))).length }, { id: 'portfolios', label: 'Portfolios' }, { id: 'products', label: 'Products' }]} active={tab} onChange={(t) => { setTab(t as Tab); setPage(1) }} />
          <div className="ads-pick-tools">
            <Input size="sm" type="search" leadingIcon={<Search size={14} />} placeholder={tab === 'products' ? 'Search a product or SKU' : 'Search campaigns'} aria-label={tab === 'products' ? 'Search a product or SKU' : 'Search campaigns'} value={q} onChange={(e) => find(e.target.value)} />
            <SegmentedControl size="sm" ariaLabel="Campaign status" value={status} onChange={(v) => { setStatus(v); setPage(1) }} options={[{ value: 'all', label: 'All' }, { value: 'enabled', label: 'Enabled' }, { value: 'paused', label: 'Paused' }]} />
            <Button size="sm" heldReason={fresh(shown).length ? null : 'Nothing more to add here'} onClick={() => add(fresh(shown))}>Add all</Button>
          </div>
          <ul className="ads-pick-list" data-lines={left ? undefined : ''} style={{ height: groups || read ? height + 48 : height }} aria-busy={read === 'loading'} aria-label="Campaigns to add">
            {left ? <li className="ads-pick-fill">{left}</li>
              : groups ? groups.map((g) => (
                <li key={g.id} className="ads-pick-group">
                  <div className="gh"><b>{g.name}</b><span>{g.sub}{g.sub && ' · '}{many(g.items.length)}</span>{fresh(g.items).length ? <Button size="xs" onClick={() => add(fresh(g.items))} aria-label={`Add ${fresh(g.items).length} of ${g.name}`}><Plus size={12} aria-hidden /> Add {fresh(g.items).length}</Button> : <i className="all"><Check size={13} aria-hidden /> All added</i>}</div>
                  <ul>{g.items.map((c) => <Row key={c.id} c={c}>{button(c)}</Row>)}</ul>
                </li>))
              : list.slice((at - 1) * per, at * per).map((c) => <Row key={c.id} c={c}>{button(c)}</Row>)}
          </ul>
          {!groups && !read && <div className="ads-pick-foot"><span>{note}</span><span className="per">Rows <Select size="xs" aria-label="Rows on one page" value={String(per)} onChange={(e) => { setPer(Number(e.target.value)); setPage(1) }}>{[25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}</Select></span><Pagination page={at} pageCount={pages} onPage={setPage} /></div>}
        </div>
        <div className="ads-pick-r">
          <div className="rh"><b>{many(added.length)} added</b>{added.length > 0 && <Button size="xs" variant="quiet" heldReason={free.length ? null : stays?.why} onClick={() => onPicked(picked.filter((id) => fixed.has(id)))}><Trash2 size={12} aria-hidden /> Remove all</Button>}</div>
          <ul className="ads-pick-list" data-lines={added.length ? '' : undefined} style={{ height: height + 88 }} aria-label="Added campaigns">
            {added.length ? added.map((c) => <Row key={c.id} c={c} short>{why.has(c.id) && <Tag tone="warning">Not possible</Tag>}{fixed.has(c.id) ? <Button size="xs" variant="quiet" heldReason={stays!.why} aria-label={`Remove ${c.name}`}><X size={14} aria-hidden /></Button> : <ToolbarButton size="sm" icon={<X size={14} />} label={`Remove ${c.name}`} onClick={() => drop(c.id)} />}</Row>)
              : <li className="ads-pick-fill"><EmptyState icon={<MousePointerClick size={20} />} title="Nothing added yet" description="Press Add on the left." /></li>}
          </ul>
        </div>
      </div></div>
    </>
  )
}
