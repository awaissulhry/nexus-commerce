'use client'

/**
 * Two panels: find or paste products on the left, what goes into the campaign on the right. A family opens to its variations of
 * this market. What Amazon refuses now cannot be added, and a press that leaves some out names them.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { Check, ChevronDown, ChevronRight, CircleX, Copy, HelpCircle, Info, MousePointerClick, Plus, RotateCw, Search as Glass, Trash2, TriangleAlert, X } from 'lucide-react'
import { EmptyState, Field, Listbox, Modal, Pagination, Tabs, Thumbnail } from '@/design-system/components'
import { Button, Checkbox, Input, Tag, Textarea, ToolbarButton } from '@/design-system/primitives'
import { NotRead } from '../../_parts/states'
import { count } from '../../campaigns/_manager/format'
import { addProducts, MOST_TYPED, plain, refused, variationName, type Family, type Said, type Word } from './products'
import type { Product } from './plans'
import { forgetSet, listSets, openSet, ROWS, saveSet, SORTS, useProducts, type ProductSet, type Search } from './useProducts'
import './makers.css'
import { Swap } from '../../_parts/Swap'
import { TypedModal } from '../../_parts/TypedKept'

const TONE = { yes: ['positive', Check], warn: ['warning', TriangleAlert], no: ['danger', CircleX], ask: ['neutral', HelpCircle] } as const
const HOVER: Partial<Record<Word, string>> = { ask: 'Amazon gave no answer. It does not mean “yes”', no: 'Amazon does not take it now' }
const SaidTag = ({ said }: { said: Said | null }) => (said ? <span title={HOVER[said.word]}><Tag tone={TONE[said.word][0]}>{said.word === 'no' ? 'No: ' : ''}{said.words}</Tag></span> : <span className="ads-small ads-muted">Asking Amazon…</span>)
const stockWords = (n: number | null): string => (n == null ? '' : n > 0 ? `${count(n)} in stock` : 'no stock')
const small = (...parts: Array<string | false | null>) => parts.filter(Boolean).join(' · ')
const SHOWN: ReadonlyArray<{ value: string; label: string }> = [{ value: '', label: 'All products' }, { value: 'yes', label: 'Can be shown' }, { value: 'warn', label: 'With a warning' }, { value: 'no', label: 'Amazon says no' }, { value: 'ask', label: 'Not checked' }]
const STATE_WORDS: Readonly<Record<string, string>> = { ACTIVE: 'Active', INACTIVE: 'Not active', DRAFT: 'Draft' }

export interface ProductPickerProps {
  market: string
  marketWords: string
  value: readonly Product[]
  onChange: (v: Product[]) => void
  /** Only this many are used (a banner shows three). */
  most?: { n: number; words: string }
  /** Something for each product at the right (the video of Single). */
  each?: (p: Product) => ReactNode
  height?: number
  /** What it is for: "products" that are sold, or that are aimed at. */
  noun?: string
  empty?: string
}

export function ProductPicker({ market, marketWords, value, onChange, most, each, height = 250, noun = 'products', empty = 'A campaign needs at least one product.' }: ProductPickerProps) {
  const [tab, setTab] = useState('find'), [s, setS] = useState<Search>({ q: '', kind: '', status: '', sort: 'updated-desc', page: 1 }), [word, setWord] = useState('')
  const [open, setOpen] = useState<string[]>([]), [says, setSays] = useState<ReactNode>(null), [text, setText] = useState(''), [busy, setBusy] = useState(false)
  const data = useProducts(market, s, open, value), on = new Set(value.map((p) => p.id)), find = (p: Partial<Search>) => setS((x) => ({ ...x, page: 1, ...p }))
  useEffect(() => { setOpen([]); setS((x) => ({ ...x, kind: '', status: '', page: 1 })); setSays(null) }, [market])

  const add = (more: readonly Product[]) => { const a = addProducts(value, more, data.said); onChange(a.list); setSays(a.says) }
  const family = async (f: Family) => { setBusy(true); const kids = await data.readKids(f.id); setBusy(false); if (kids.length) add(kids); else setSays(`${f.name}: its variations could not be read, or none of them is in ${marketWords}.`) }
  const drop = (ids: readonly string[]) => { const gone = new Set(ids); onChange(value.filter((p) => !gone.has(p.id))) }
  const paste = async () => {
    setBusy(true)
    try { const r = await data.typed(text, marketWords), a = addProducts(value, r.found, data.said); onChange(a.list); setSays(a.says ?? r.says); if (a.says == null && / All found\.$/.test(r.says)) setText('') }
    catch { setSays('Your products could not be read. This does not mean “not found”: try again.') } finally { setBusy(false) }
  }
  // The word of Amazon is known for what stands on this page only, so the choice says how many of these it leaves.
  const shown = word ? data.list.filter((p) => (p.variations ? false : data.said(p)?.word === word)) : data.list, pages = Math.max(1, Math.ceil(data.total / ROWS))
  const addShown = async () => { setBusy(true); const all: Product[] = []; for (const p of shown) all.push(...(p.variations ? await data.readKids(p.id) : [p])); setBusy(false); add(all) }

  const line = (p: Family) => {
    const kids = data.kids[p.id], is = open.includes(p.id), list = Array.isArray(kids) ? kids : [], has = p.variations ? value.filter((v) => v.parentId === p.id).length : on.has(p.id) ? 1 : 0, said = p.variations ? null : data.said(p)
    return (
      <li key={p.id} className="mk-fam">
        <div className="ads-pick-row">
          {p.variations ? <ToolbarButton size="sm" icon={is ? <ChevronDown size={14} /> : <ChevronRight size={14} />} label={`${is ? 'Hide' : 'Show'} the variations of ${p.name}`} aria-expanded={is} onClick={() => { setOpen(is ? open.filter((x) => x !== p.id) : [...open, p.id]); if (!is) void data.readKids(p.id) }} /> : <span style={{ width: 24, flex: 'none' }} />}
          <Thumbnail src={p.imageUrl} alt="" size="grid" />
          <span className="nm">{p.name || p.sku}<em>{p.variations ? small(p.sku, Array.isArray(kids) ? `${list.length} of ${p.variations} in ${marketWords}` : `${p.variations} variations`, Array.isArray(kids) && stockWords(list.reduce((a, k) => a + (k.stock ?? 0), 0))) : small(p.sku, p.asin, stockWords(p.stock))}</em></span>
          {!p.variations && <SaidTag said={said} />}
          <span className="do">{has && (!p.variations || (list.length > 0 && has >= list.filter((k) => !refused(data.said(k))).length)) ? <span className="added"><Check size={13} aria-hidden /> {p.variations ? `${has} added` : 'Added'}</span>
            : <Button size="xs" heldReason={busy ? 'One moment…' : refused(said) ? `Amazon does not take it: ${said!.words.toLowerCase()}` : null} aria-label={`Add ${p.name}`} onClick={() => (p.variations ? void family(p) : add([p]))}><Plus size={12} aria-hidden /> {p.variations ? (has ? 'Add the rest' : 'Add all') : 'Add'}</Button>}</span>
        </div>
        {is && (kids === 'notRead' ? <div className="kids"><NotRead what="Its variations" onRetry={() => void data.readKids(p.id)}>This does not mean that it has none.</NotRead></div>
          : kids === 'reading' || !kids ? <div className="kids"><span className="ads-sub">Reading its variations…</span></div>
          : !list.length ? <div className="kids"><span className="ads-sub">None of its variations is in {marketWords}.</span></div>
          : <ul className="kids">{list.map((k) => { const w = data.said(k), no = refused(w); return (
            <li key={k.id}><span className="nm"><Checkbox checked={on.has(k.id)} disabled={no && !on.has(k.id)} onChange={() => (on.has(k.id) ? drop([k.id]) : add([k]))} label={variationName(k, p)} /></span><span className="ads-small ads-sub">{stockWords(k.stock)}</span><SaidTag said={w} /><ToolbarButton size="sm" icon={<Copy size={12} />} label={`Copy ${k.asin || k.sku}`} onClick={() => void navigator.clipboard?.writeText(k.asin || k.sku)} /></li>) })}
            <li><Button size="xs" variant="quiet" onClick={() => drop(list.map((k) => k.id))} heldReason={has ? null : 'None of them is added'}>Take all of them off</Button></li></ul>)}
      </li>
    )
  }
  const nothing = !market ? <EmptyState icon={<Glass size={20} />} title="Pick a market first" description="Which products you can add depends on it." />
    : data.state === 'notRead' ? <NotRead what="The products" onRetry={data.again}>This is not “nothing found”: Nexus could not reach your products. What you added is safe.</NotRead>
    : data.state === 'reading' && !data.list.length ? <EmptyState icon={<RotateCw size={20} />} title="Reading your products" description="This takes a few seconds." />
    : !shown.length ? <EmptyState icon={<Glass size={20} />} title="No product fits" description={word ? 'None of the products on this page.' : `Nothing in ${marketWords} for these words.`} action={<Button size="sm" onClick={() => { setWord(''); find({ q: '', kind: '', status: '' }) }}>Show all products</Button>} /> : null
  return (
    <div className="ads-pick-room mk-pick"><div className="ads-pick">
      <div className="ads-pick-l">
        <Tabs ariaLabel="Find products" tabs={[{ id: 'find', label: 'Find products' }, { id: 'type', label: 'Type or paste' }]} active={tab} onChange={setTab} />
        {tab === 'find' ? <>
          <div className="ads-pick-tools">
            <Input size="sm" type="search" leadingIcon={<Glass size={14} />} placeholder="Name, SKU or ASIN" aria-label="Find products" value={s.q} onChange={(e) => find({ q: e.target.value })} />
            <Listbox size="sm" width={140} ariaLabel="Kind" value={s.kind} onChange={(kind) => find({ kind })} options={[{ value: '', label: 'All kinds' }, ...data.kinds.map((k) => ({ value: k, label: k.charAt(0) + k.slice(1).toLowerCase().replace(/_/g, ' ') }))]} />
            <Listbox size="sm" width={134} ariaLabel="Can it be shown?" value={word} onChange={setWord} options={[...SHOWN]} />
            <Listbox size="sm" width={122} ariaLabel="State" value={s.status} onChange={(status) => find({ status })} options={[{ value: '', label: 'Any state' }, ...data.states.map((x) => ({ value: x, label: STATE_WORDS[x] ?? x.toLowerCase() }))]} />
            <Listbox size="sm" width={124} ariaLabel="Sort" value={s.sort} onChange={(sort) => find({ sort })} options={[...SORTS, { value: 'sold', label: 'Sells best', disabled: true, title: 'Planned: the search does not know the sales yet' }]} />
          </div>
          {data.askFailed && <p className="mk-said"><Info size={13} aria-hidden /><span>Amazon could not be asked which products it takes. “Not checked” does not mean “yes”.</span></p>}
          <ul className="ads-pick-list" data-lines={nothing ? undefined : ''} style={{ height }} aria-label="Products to add" aria-busy={data.state === 'reading'}>{nothing ? <li className="ads-pick-fill">{nothing}</li> : shown.map(line)}</ul>
          <div className="ads-pick-foot"><span className="ads-sub">{data.total ? `${(s.page - 1) * ROWS + 1}–${Math.min(s.page * ROWS, data.total)} of ${count(data.total)}${word ? `, ${shown.length} shown` : ''}` : ''}</span><Button size="xs" heldReason={busy ? 'One moment…' : shown.length ? null : 'Nothing is shown'} onClick={() => void addShown()}>Add all shown</Button><Pagination page={Math.min(s.page, pages)} pageCount={pages} onPage={(page) => setS((x) => ({ ...x, page }))} /></div>
        </> : (
          <div className="mk-paste">
            <Textarea rows={9} value={text} onChange={(e) => setText(e.target.value)} placeholder={`One name, SKU or ASIN on each line, at most ${MOST_TYPED}`} aria-label="Products to add" />
            <div className="do"><Button size="sm" variant="primary" heldReason={!market ? 'Pick a market first' : !text.trim() ? 'Type something first' : busy ? 'Looking…' : null} onClick={() => void paste()}><Swap now={busy ? 'Looking…' : 'Add these products'} all={['Looking…', 'Add these products']} /></Button><span className="ads-small ads-sub">Nexus looks in {marketWords || 'your market'} only.</span></div>
          </div>
        )}
      </div>
      <div className="ads-pick-r">
        <div className="rh"><b>{count(value.length)} {noun} added</b><span className="ads-row tight"><Sets market={market} value={value} onOpen={(products, note) => { onChange(products); setSays(note) }} onSaid={setSays} />{value.length > 0 && <ToolbarButton size="sm" icon={<Trash2 size={13} />} label="Remove all" onClick={() => { onChange([]); setSays(null) }} />}</span></div>
        {says && <p className="mk-said" role="status"><Info size={13} aria-hidden /><span>{says}</span><ToolbarButton size="sm" icon={<X size={12} />} label="Close" onClick={() => setSays(null)} /></p>}
        <ul className="ads-pick-list" data-lines={value.length ? '' : undefined} style={{ minHeight: height + 86 }} aria-label={`Added ${noun}`}>
          {value.length ? value.map((p, i) => { const w = data.said(p), out = most && i >= most.n; return (
            <li key={p.id} className="ads-pick-row" data-off={out || undefined}><Thumbnail src={p.imageUrl} alt="" size="grid" /><span className="nm">{p.name || p.sku}<em>{small(p.sku, p.asin, out ? most.words : p.stock === 0 ? 'no stock: shown again when it is back' : stockWords(p.stock))}</em></span>{w && w.word !== 'yes' && w.word !== 'ask' && <SaidTag said={w} />}{each?.(p)}<ToolbarButton size="sm" icon={<X size={14} />} label={`Remove ${p.name || p.sku}`} onClick={() => drop([p.id])} /></li>) })
            : <li className="ads-pick-fill"><EmptyState icon={<MousePointerClick size={20} />} title="Nothing added yet" description={empty} /></li>}
        </ul>
      </div>
    </div></div>
  )
}

/** Kept baskets of this market: open one, keep this one under a name, take one away. */
function Sets({ market, value, onOpen, onSaid }: { market: string; value: readonly Product[]; onOpen: (p: Product[], note: string | null) => void; onSaid: (n: ReactNode) => void }) {
  const [sets, setSets] = useState<ProductSet[] | 'notRead' | null>(null), [ask, setAsk] = useState<'keep' | 'gone' | null>(null), [name, setName] = useState(''), [busy, setBusy] = useState(false), [bad, setBad] = useState<string | null>(null), [round, setRound] = useState(0)
  useEffect(() => { let alive = true; setSets(null); if (market) listSets(market).then((x) => { if (alive) setSets(x) }).catch(() => { if (alive) setSets('notRead') }); return () => { alive = false } }, [market, round])
  const list = Array.isArray(sets) ? sets : [], none = sets === 'notRead' ? 'Not read' : sets || !market ? 'No sets' : 'Reading…'
  const open = async (id: string) => {
    try { const r = await openSet(id); onOpen(r.products.map(plain), r.gone.length ? `${r.products.length} of ${r.products.length + r.gone.length} are in the set today. Left out: ${r.gone.slice(0, 6).join(', ')}${r.gone.length > 6 ? ` and ${r.gone.length - 6} more` : ''}.` : null) }
    catch (e) { onSaid(`The set could not be opened: ${(e as Error).message}`) }
  }
  const keep = async () => { setBusy(true); setBad(null); try { const r = await saveSet(market, name.trim(), value.map((p) => p.id)); setAsk(null); onSaid(`Kept as “${name.trim()}”, ${r.count} products.`); setName(''); setRound((n) => n + 1) } catch (e) { setBad((e as Error).message) } finally { setBusy(false) } }
  const forget = async (x: ProductSet) => { setBusy(true); try { await forgetSet(x.id); setSets(list.filter((y) => y.id !== x.id)) } catch (e) { setBad((e as Error).message) } finally { setBusy(false) } }
  return <>
    <Listbox size="xs" width={116} ariaLabel="My sets" value="" emptyIsPlaceholder placeholder="My sets" emptyLabel={none} disabled={!market} onChange={(id) => void open(id)} options={list.map((x) => ({ value: x.id, label: `${x.name} (${x.count})` }))} actions={sets === 'notRead' ? [{ id: 'again', label: 'Read them again', onSelect: () => setRound((n) => n + 1) }] : list.length ? [{ id: 'gone', label: 'Take a set away…', onSelect: () => { setBad(null); setAsk('gone') } }] : undefined} />
    <Button size="xs" heldReason={!value.length ? 'Add products first' : null} onClick={() => { setBad(null); setAsk('keep') }}>Keep as a set…</Button>
    {ask === 'keep' && <TypedModal open onClose={() => setAsk(null)} size="sm" title="Keep these products as a set" subtitle={`${value.length} products. You find them again under “My sets”.`} busy={busy} footer={<><Button onClick={() => setAsk(null)}>Cancel</Button><span className="ads-grow" /><Button variant="primary" heldReason={busy ? 'One moment…' : !name.trim() ? 'Give it a name' : null} onClick={() => void keep()}>Keep it</Button></>}><Field label="Name" error={bad ?? undefined}><Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} data-autofocus /></Field></TypedModal>}
    {ask === 'gone' && <Modal open onClose={() => setAsk(null)} size="sm" title="Take a set away" subtitle="Only the set goes. The products and your campaigns stay." footer={<><span className="ads-grow" /><Button variant="primary" onClick={() => setAsk(null)}>Done</Button></>}><div className="ads-col">{list.map((x) => <div className="mk-draft" key={x.id}><span className="ads-two-line ads-wraps"><b>{x.name}</b><em>{x.count} products</em></span><Button size="sm" heldReason={busy ? 'One moment…' : null} onClick={() => void forget(x)}>Take away</Button></div>)}{!list.length && <p className="ads-sub">No sets for this market.</p>}{bad && <p className="ads-sub mk-over">{bad}</p>}</div></Modal>}
  </>
}
