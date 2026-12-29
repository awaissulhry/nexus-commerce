'use client'

/** The table of the campaigns that will be built: every cell can be written in, and ticked lines change together. */
import { useMemo, useState } from 'react'
import { Pencil, Plus, RotateCcw, Trash2, X } from 'lucide-react'
import { Banner, Field, Listbox, Menu, SummaryTable, Tabs } from '@/design-system/components'
import { Button, Checkbox, Input, Textarea, Toggle, ToolbarButton } from '@/design-system/primitives'
import { currencySymbol } from '../../_shell/adsMarkets'
import { money, unitsOf } from '../../campaigns/_manager/format'
import type { StartNumber } from '../_makers/launch'
import { Card, MoneyCell, Numbers } from '../_makers/parts'
import { AUTO_WORDS, autoBid, bidWhy, dayWhy, emptyPlans, matchWords, signed, typedWords, type AutoGroup, type Block, type Plan, type Product, type Word } from '../_makers/plans'
import { NameArea } from '../_makers/NameArea'
import { ProductPicker } from '../_makers/ProductPicker'
import { TriTick } from '../_makers/TriTick'
import { Swap } from '../../_parts/Swap'
import { Table } from '../../_parts/Table'
import type { MakerForm } from '../_makers/useMaker'
import { BlocksPanel, WordsPanel } from '../_makers/WordsPanel'
import type { Idea } from '../_makers/words'
import { bidBy, moreBlocks, moreProducts, moreWords, newName, themeWords, TICKS, withLines, wizardNumbers, wizardPlans, type NewNames, type WizardForm } from './wizard'
import { sameAs, TypedModal } from '../../_parts/TypedKept'

type One = 'words' | 'groups' | 'products' | 'blocks'
type Many = 'add-words' | 'add-blocks' | 'add-products' | 'bid' | 'budget' | 'pct' | 'rename'
const MATCH_OF = { Broad: 'BROAD', Phrase: 'PHRASE', Exact: 'EXACT' } as const
const lines = (n: number) => `${n} ${n === 1 ? 'campaign' : 'campaigns'}`

export function Setup({ f, set, currency, market, start, ideas, reading }: { f: WizardForm; set: MakerForm<WizardForm>['set']; currency: string; market: string; start: StartNumber | null; ideas: readonly Idea[]; reading: boolean }) {
  const plans = useMemo(() => wizardPlans(f), [f]), [ticked, setTicked] = useState<string[]>([]), [one, setOne] = useState<{ id: string; what: One } | null>(null), [many, setMany] = useState<Many | null>(null)
  const on = plans.filter((p) => ticked.includes(p.id)), write = (ids: readonly string[], change: (p: Plan) => Partial<Plan>) => set((x) => withLines(x, ids, change)), ids = on.map((p) => p.id), none = emptyPlans(plans), open = one && plans.find((p) => p.id === one.id)
  const off = (gone: readonly string[]) => { set((x) => ({ gone: [...new Set([...x.gone, ...gone])] })); setTicked((t) => t.filter((id) => !gone.includes(id))) }
  const aim = (p: Plan): { words: string; bad: boolean; what: One } => p.kind === 'auto' ? { what: 'groups', bad: !p.auto.some((g) => g.on), words: p.auto.every((g) => g.on) ? 'All 4 groups' : `${p.auto.filter((g) => g.on).length} of 4 groups` } : p.kind === 'pat' ? { what: 'products', bad: !p.products.length, words: p.products.length ? `${p.products.length} products` : 'None yet' } : { what: 'words', bad: !p.words.length, words: p.words.length ? `${p.words.length} words` : 'None yet' }
  const blocked = (p: Plan) => { const auto = p.blocks.filter((b) => b.auto).length, hand = p.blocks.length - auto + p.blockProducts.length; return hand && auto ? `${hand} + ${auto} apart` : auto ? `${auto} apart` : hand ? `${hand}` : 'None' }
  return (
    <Card step={3} title="Campaign setup" sub={`Each campaign has one bid for all its words. Tick some lines to change them together.`} right={<Button size="sm" heldReason={f.gone.length || Object.keys(f.lines).length ? null : 'Nothing was changed'} onClick={() => { set({ gone: [], lines: {} }); setTicked([]) }}><RotateCcw size={13} aria-hidden /> Back to the start</Button>}>
      <Numbers each bid={f.bid} day={f.day} currency={currency} market={market} start={start} onBid={(bid) => set((x) => wizardNumbers(x, { bid }))} onDay={(day) => set((x) => wizardNumbers(x, { day }))} />
      <div className="ads-row">
        <TriTick on={on.length > 0 && on.length === plans.length} some={on.length > 0} onChange={(v) => setTicked(v ? plans.map((p) => p.id) : [])} label={<Swap start now={on.length ? `${lines(on.length)} ticked` : 'Tick all'} all={[`${lines(plans.length)} ticked`]} />} />
        <Menu label="Tick…" triggerProps={{ className: 'nds-btn sm' }} items={TICKS.map((t) => ({ id: t.id, label: `${t.label} (${plans.filter(t.is).length})`, onSelect: () => setTicked(plans.filter(t.is).map((p) => p.id)) }))} />
        {on.length > 0 && <><Button size="sm" heldReason={on.some((p) => p.kind === 'keyword') ? null : 'None of them has words'} onClick={() => setMany('add-words')}><Plus size={12} aria-hidden /> Words</Button><Button size="sm" onClick={() => setMany('add-blocks')}><Plus size={12} aria-hidden /> Blocked</Button><Button size="sm" heldReason={on.some((p) => p.kind === 'pat') ? null : 'None of them aims at products'} onClick={() => setMany('add-products')}><Plus size={12} aria-hidden /> Products</Button><Button size="sm" onClick={() => setMany('bid')}>Bid…</Button><Button size="sm" onClick={() => setMany('budget')}>Budget…</Button><Button size="sm" onClick={() => setMany('pct')}>Bid by %…</Button><Button size="sm" onClick={() => setMany('rename')}>Rename…</Button>
          <Menu label="Empty" triggerProps={{ className: 'nds-btn sm' }} items={[{ id: 'k', label: 'Words', onSelect: () => write(ids, () => ({ words: [] })) }, { id: 'n', label: 'Blocked words and products', onSelect: () => write(ids, () => ({ blocks: [], blockProducts: [] })) }, { id: 'p', label: 'Products', onSelect: () => write(ids, () => ({ products: [] })) }]} />
          <ToolbarButton size="sm" icon={<Trash2 size={14} />} label={`Remove ${lines(on.length)}`} onClick={() => off(ids)} /></>}
      </div>
      <Table label="Campaign setup" columns={['', 'Campaign', 'Kind', 'Bid', 'Budget a day', 'Aims at', 'Blocked', /* the table knows a column by its head: two empty ones would be one */ ' ']} widths={['36px', undefined, '100px', '102px', '116px', '118px', '106px', '40px']} align={[undefined, undefined, undefined, undefined, undefined, 'left', 'left', 'right']}
        rows={plans.map((p) => { const a = aim(p), tick = ticked.includes(p.id); return { id: p.id, cells: [
          <Checkbox key="t" checked={tick} onChange={(e) => setTicked((t) => (e.target.checked ? [...t, p.id] : t.filter((x) => x !== p.id)))} aria-label={`Tick ${p.name}`} />,
          <NameArea key="n" value={p.name} label={`Name of ${p.name}`} bad={!p.name.trim()} onChange={(name) => write([p.id], () => ({ name, ownName: true }))} />,
          <span key="k" className="ads-two-line ads-wraps"><b>{p.match.includes('&') ? 'All matches' : matchWords(p)}</b>{p.theme !== '-' && <em>{themeWords(p.theme)}</em>}</span>,
          <MoneyCell key="b" aria={`Bid of ${p.name}`} currency={currency} value={p.bid} bad={bidWhy(p.bid, currency)} onChange={(bid) => write([p.id], () => ({ bid }))} />,
          <MoneyCell key="d" aria={`Budget of ${p.name}`} currency={currency} value={p.budget} bad={dayWhy(p.budget, currency)} onChange={(budget) => write([p.id], () => ({ budget }))} />,
          <Button key="a" size="xs" aria-label={`${a.words}: change what ${p.name} aims at`} onClick={() => setOne({ id: p.id, what: a.what })}><Pencil size={11} aria-hidden /> <span className={a.bad ? 'mk-over' : undefined}>{a.words}</span></Button>,
          <Button key="x" size="xs" aria-label={`${blocked(p)}: change what ${p.name} blocks`} onClick={() => setOne({ id: p.id, what: 'blocks' })}><Pencil size={11} aria-hidden /> {blocked(p)}</Button>,
          <ToolbarButton key="r" size="sm" icon={<X size={14} />} label={`Remove ${p.name}`} onClick={() => off([p.id])} />] } })} />
      {none.length > 0 && <Banner tone="warning" title={`${lines(none.length)} ${none.length === 1 ? 'has' : 'have'} nothing to aim at`} action={<Button size="sm" onClick={() => setOne({ id: none[0]!.id, what: none[0]!.kind === 'pat' ? 'products' : 'words' })}>{none[0]!.kind === 'pat' ? 'Add products…' : 'Add words…'}</Button>}>That costs nothing, but it also shows nothing.</Banner>}
      {open && one && <OneWindow key={`${one.id}${one.what}`} plan={open} what={one.what} f={f} plans={plans} currency={currency} market={market} ideas={ideas} reading={reading} onClose={() => setOne(null)} onSave={(to, change) => { write(to, change); setOne(null) }} />}
      {many && on.length > 0 && <ManyWindow what={many} plans={on} f={f} currency={currency} market={market} onClose={() => setMany(null)} onSave={(change) => { write(ids, change); setMany(null) }} />}
    </Card>
  )
}

/** The words, the groups, the products or the blocks of one campaign. Nothing changes before "Save". */
function OneWindow({ plan: p, what, f, plans, currency, market, ideas, reading, onClose, onSave }: { plan: Plan; what: One; f: WizardForm; plans: readonly Plan[]; currency: string; market: string; ideas: readonly Idea[]; reading: boolean; onClose: () => void; onSave: (ids: string[], change: (p: Plan) => Partial<Plan>) => void }) {
  const [words, setWords] = useState<Word[]>(p.words), [products, setProducts] = useState<Product[]>(p.products), [blocks, setBlocks] = useState<Block[]>(p.blocks), [blocked, setBlocked] = useState<Product[]>(p.blockProducts), [groups, setGroups] = useState<AutoGroup[]>(p.auto), [tab, setTab] = useState('w'), [also, setAlso] = useState<string[]>([])
  // The same words for the other matches of their group, in one go.
  const like = what === 'words' ? plans.filter((x) => x.kind === 'keyword' && x.theme === p.theme && x.id !== p.id) : []
  const save = () => { const texts = words.map((w) => w.text); onSave([p.id, ...also], (x) => what === 'words' ? (x.id === p.id ? { words } : { words: moreWords(x, texts) }) : what === 'products' ? { products } : what === 'groups' ? { auto: groups } : { blocks, blockProducts: blocked }) }
  const foot = <>{like.length > 0 && <><span className="ads-sub">Also into:</span>{like.map((x) => <Checkbox key={x.id} checked={also.includes(x.id)} onChange={(e) => setAlso((a) => (e.target.checked ? [...a, x.id] : a.filter((y) => y !== x.id)))} label={x.match} />)}</>}<span className="ads-grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>
  const auto = blocks.filter((b) => b.auto).length
  return (
    <TypedModal open changed={!sameAs([words, products, blocks, blocked, groups], [p.words, p.products, p.blocks, p.blockProducts, p.auto])} onClose={onClose} size={what === 'groups' ? 'lg' : 'xl'} title={{ words: 'Words', products: 'Products to aim at', groups: 'Automatic: 4 groups', blocks: 'Blocked' }[what]} subtitle={what === 'groups' ? `${p.name}. Each group has its own bid.` : p.name} footer={foot}>
      {what === 'words' ? <WordsPanel value={words} onChange={setWords} ideas={ideas} reading={reading} kinds={[p.match in MATCH_OF ? MATCH_OF[p.match as keyof typeof MATCH_OF] : 'BROAD']} oneBid={p.bid} currency={currency} />
        : what === 'products' ? <ProductPicker market={f.market} marketWords={market} value={products} onChange={setProducts} noun="products to aim at" empty="Your ad is shown on the pages of these products." />
        : what === 'groups' ? <SummaryTable label="Groups" density="roomy" stackOnPhone columns={['On', 'Group', 'Bid', 'Idea']} widths={['12%', '48%', '20%', '20%']} align={[undefined, undefined, undefined, 'right']} rows={AUTO_WORDS.map((w) => { const g = groups.find((x) => x.key === w.key)!, idea = autoBid({ ...g, bid: '' }, p.bid), put = (o: Partial<AutoGroup>) => setGroups((all) => all.map((x) => (x.key === w.key ? { ...x, ...o } : x))); return { id: w.key, cells: [
            <Toggle key="t" checked={g.on} onChange={(v) => put({ on: v })} aria-label={w.label} />, <span key="n" className="ads-two-line ads-wraps"><b>{w.label}</b><em>{w.says}</em></span>, <MoneyCell key="b" aria={`Bid of ${w.label}`} currency={currency} value={g.bid} placeholder={idea?.toFixed(2)} bad={g.bid.trim() ? bidWhy(g.bid, currency) : null} onChange={(bid) => put({ bid })} />, <Button key="i" size="xs" heldReason={idea == null ? 'Give the campaign a bid first' : null} onClick={() => idea != null && put({ bid: idea.toFixed(2) })}>{idea == null ? '–' : money(Math.round(idea * unitsOf(currency)), currency)}</Button>] } })} />
        : <div className="ads-col ads-gap"><Tabs ariaLabel="Blocked" tabs={[{ id: 'w', label: 'Words', count: blocks.length }, { id: 'p', label: 'Products', count: blocked.length }]} active={tab} onChange={setTab} />{auto > 0 && <p className="ads-sub">{auto} words come from “Keep them apart”. They change by themselves with your words. Add your own on top.</p>}{tab === 'w' ? <BlocksPanel value={blocks} onChange={setBlocks} height={220} /> : <ProductPicker market={f.market} marketWords={market} value={blocked} onChange={setBlocked} noun="blocked products" empty="Your ad is not shown on the pages of a blocked product." />}</div>}
    </TypedModal>
  )
}

const TITLE: Readonly<Record<Many, string>> = { 'add-words': 'Add words', 'add-blocks': 'Add blocked words', 'add-products': 'Add products to aim at', bid: 'Bid', budget: 'Budget a day', pct: 'Bid, by %', rename: 'New names' }
function ManyWindow({ what, plans, f, currency, market, onClose, onSave }: { what: Many; plans: readonly Plan[]; f: WizardForm; currency: string; market: string; onClose: () => void; onSave: (change: (p: Plan) => Partial<Plan>) => void }) {
  const [text, setText] = useState(''), [match, setMatch] = useState<Block['match']>('EXACT'), [products, setProducts] = useState<Product[]>([]), [names, setNames] = useState<NewNames>({ front: '', behind: '', from: '', to: '' })
  const words = typedWords(text), pct = signed(text) ?? 0, reach = what === 'add-words' ? plans.filter((p) => p.kind === 'keyword') : what === 'add-products' ? plans.filter((p) => p.kind === 'pat') : plans, n = reach.length
  const why = what === 'add-words' || what === 'add-blocks' ? (words.length ? null : 'Type a word first') : what === 'add-products' ? (products.length ? null : 'Add a product first') : what === 'bid' ? bidWhy(text, currency) : what === 'budget' ? dayWhy(text, currency) : what === 'pct' ? (pct !== 0 && pct > -100 ? null : 'Type a number, for example 10 or -10') : names.front || names.behind || names.from ? null : 'Type something first'
  const go = () => onSave((p) => what === 'add-words' ? { words: moreWords(p, words) } : what === 'add-blocks' ? { blocks: moreBlocks(p, words, match) } : what === 'add-products' ? (p.kind === 'pat' ? { products: moreProducts(p.products, products) } : {}) : what === 'bid' ? { bid: text.trim() } : what === 'budget' ? { budget: text.trim() } : what === 'pct' ? { bid: bidBy(p.bid, pct) } : { name: newName(p.name, names), ownName: true })
  return (
    <TypedModal open changed={products.length > 0} onClose={onClose} size={what === 'add-products' ? 'xl' : what === 'add-words' || what === 'add-blocks' ? 'md' : 'sm'} title={`${TITLE[what]}: ${lines(n)}`} subtitle={n < plans.length ? `${plans.length - n} of the ticked ones cannot have ${what === 'add-words' ? 'words' : 'products'} and are left out.` : undefined} footer={<><Button onClick={onClose}>Cancel</Button><span className="ads-grow" /><Button variant="primary" heldReason={why} onClick={go}>Change {n}</Button></>}>
      {what === 'add-products' ? <ProductPicker market={f.market} marketWords={market} value={products} onChange={setProducts} noun="products to aim at" empty="They go into every ticked campaign that aims at products." />
        : what === 'add-words' || what === 'add-blocks' ? <div className="ads-col ads-gap">{what === 'add-blocks' && <Field label="Block"><Listbox width={160} ariaLabel="Block" value={match} onChange={(m) => setMatch(m as Block['match'])} options={[{ value: 'EXACT', label: 'Exact' }, { value: 'PHRASE', label: 'Phrase' }]} /></Field>}<Textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder="One word or search on each line" aria-label={TITLE[what]} data-autofocus /><p className="ads-small ads-sub">What a campaign has already is not added again.</p></div>
        : what === 'rename' ? <div className="ads-col ads-gap"><Field label="Put in front"><Input value={names.front} placeholder="For example: Q1-" onChange={(e) => setNames({ ...names, front: e.target.value })} data-autofocus /></Field><Field label="Put behind"><Input value={names.behind} placeholder="For example: -v2" onChange={(e) => setNames({ ...names, behind: e.target.value })} /></Field><Field label="Or replace"><span className="ads-row ads-nowrap"><Input value={names.from} placeholder="this" aria-label="Replace this" onChange={(e) => setNames({ ...names, from: e.target.value })} /><Input value={names.to} placeholder="with that" aria-label="With that" onChange={(e) => setNames({ ...names, to: e.target.value })} /></span></Field><p className="ads-small ads-sub ads-any">{plans[0]!.name} → <b>{newName(plans[0]!.name, names)}</b></p></div>
        : <Field label={what === 'pct' ? 'Up or down by' : 'New value'} hint={what === 'pct' ? `-10 makes every bid 10% lower, never under ${currencySymbol(currency)}0.02` : '0,45 and 0.45 both work'}><Input inputMode="decimal" prefix={what === 'pct' ? undefined : currencySymbol(currency)} suffix={what === 'pct' ? '%' : undefined} value={text} onChange={(e) => setText(e.target.value)} aria-label={TITLE[what]} data-autofocus /></Field>}
    </TypedModal>
  )
}
