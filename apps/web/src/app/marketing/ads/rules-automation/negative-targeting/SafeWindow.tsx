'use client'

/** The protected words: no rule, no Brain and no Claude may block a search with one of them, or pause such a keyword. Add, take away, what they keep safe now, and who changed the list. Only in Nexus: nothing goes to the shop. */
import { useMemo, useState } from 'react'
import { Plus, Undo2 } from 'lucide-react'
import { Banner, Disclosure, Field, Listbox, SummaryTable, Timeline, type TimelineStep } from '@/design-system/components'
import { DetailModal } from '@/design-system/patterns'
import { Button, Input, Tag } from '@/design-system/primitives'
import { AdsLink, marketName } from '../../_frame'
import { serverWords } from '../../_shared/serverWords'
import { NotRead } from '../../_parts/states'
import { Swap } from '../../_parts/Swap'
import { Wraps } from '../../_parts/Wraps'
import type { ScopeIndex } from '../_shared/scopeFilter/scopeFilterModel'
import { sums } from '../_searches/words'
import { dayWords } from '../bid/_shared/format'
import { tabHref } from '../control-room/roomTabs'
import type { SafeTab } from './address'
import { Later } from './parts'
import { News, ReadingRows } from './tabs'
import { freeHeldOf } from './waste/FreeWindow'
import { cash, nameOf, ownerWord, searches, type Row } from './waste/rows'
import type { WasteTasks } from './waste/useWasteTasks'
import { protectWord, unprotectWord, type NewWord } from './waste/wasteApi'
import type { ProtectedWord, ProtectedWords } from './waste/wasteTypes'

const HOW: Readonly<Record<ProtectedWord['match'], string>> = { CONTAINS: 'Any search with it', PREFIX: 'Searches that start with it', EXACT: 'Only this search' }
const placeOf = (w: Pick<ProtectedWord, 'market' | 'campaign'>): string => w.campaign?.name ?? (w.market ? marketName(w.market) : 'Everywhere')
/** "one, two" is two words; the same word twice is one. */
export const wordsIn = (text: string): string[] => [...new Set(text.split(/[,\n]/).map((w) => w.trim().toLowerCase().replace(/\s+/g, ' ')).filter(Boolean))]
interface Said { tone: 'success' | 'danger' | 'warning'; title: string; no: string[]; back?: () => Promise<Said> }

export function SafeWindow({ read, error, again, first, tab, onTab, rows, markets, index, t, held, freeHeld, onFree, onRow, onClose }: {
  read: ProtectedWords | null; error: string | null; /** Reads the list, and the rows that hang on it. */ again: () => Promise<unknown>
  /** Words to protect, already typed. */ first: string; tab: SafeTab; onTab: (t: SafeTab) => void
  /** The rows of the page: what each word keeps safe now. Null while they are read. */ rows: Row[] | null; markets: string[]; index: ScopeIndex | null
  t: WasteTasks; /** Why the list may not be changed. */ held: string | null; freeHeld: string | null; onFree: (rows: Row[]) => void; onRow: (id: string) => void; onClose: () => void
}) {
  const [typed, setTyped] = useState(first), [how, setHow] = useState<ProtectedWord['match']>('CONTAINS'), [place, setPlace] = useState('all'), [camp, setCamp] = useState(''), [why, setWhy] = useState(''), [ask, setAsk] = useState<string | null>(null), [busy, setBusy] = useState<string | null>(null), [said, setSaid] = useState<Said | null>(null)
  const list = read?.words ?? [], names = wordsIn(typed), safe = useMemo(() => rows?.filter((r) => r.group === 'protected') ?? null, [rows]), camps = useMemo(() => [...(index?.campaigns.values() ?? [])].filter((c) => c.live).sort((a, b) => a.name.localeCompare(b.name)), [index])
  const keeps = useMemo(() => { const m = new Map<string, Row[]>(); for (const r of safe ?? []) for (const x of r.w.protection?.terms ?? []) m.set(x.id, [...(m.get(x.id) ?? []), r]); return m }, [safe]), money = (x: Row[]) => sums(x.map((r) => ({ currency: r.w.currency, market: r.w.market, cents: r.w.d?.spendCents })))
  const sorted = useMemo(() => [...list].sort((a, b) => (keeps.get(b.id)?.length ?? 0) - (keeps.get(a.id)?.length ?? 0) || a.term.localeCompare(b.term)), [list, keeps])
  const asNew = (w: ProtectedWord): NewWord => ({ term: w.term, matchType: w.match, marketplace: w.market, campaignId: w.campaign?.id ?? null, reason: w.reason })
  const add = async (words: NewWord[]): Promise<Said> => {
    const ids: string[] = [], no: string[] = []
    // One word is one line of the list, and each says its own no.
    for (const w of words) { const o = await protectWord(w); if (o.ok) { if (o.data.item?.id) ids.push(o.data.item.id) } else no.push(`“${w.term}”: ${serverWords(o.words)}`) }
    await again()
    const n = words.length - no.length
    return { tone: no.length ? (n ? 'warning' : 'danger') : 'success', title: n ? `${n === 1 ? `“${words.find((w) => !no.some((x) => x.startsWith(`“${w.term}”`)))?.term}” is` : `${n} words are`} protected now` : 'Nothing was protected', no, ...(ids.length ? { back: () => drop(ids, n === 1 ? words[0]!.term : `${n} words`) } : {}) }
  }
  const drop = async (ids: string[], name: string, was?: ProtectedWord): Promise<Said> => {
    const no: string[] = []
    for (const id of ids) { const o = await unprotectWord(id); if (!o.ok) no.push(serverWords(o.words)) }
    await again()
    return no.length === ids.length ? { tone: 'danger', title: 'It is still protected', no: [...new Set(no)] } : { tone: 'success', title: `${/ words$/.test(name) ? name : `“${name}”`} ${/ words$/.test(name) ? 'are' : 'is'} not protected any more`, no: [...new Set(no)], ...(was ? { back: () => add([asNew(was)]) } : {}) }
  }
  const run = async (key: string, go: () => Promise<Said>) => { setBusy(key); setSaid(null); const s = await go(); setBusy(null); setSaid(s); return s }
  const wait = busy ? 'One moment…' : null, noAdd = held ?? wait ?? (!names.length ? 'Type a word first' : place === 'one' && !camp ? 'Pick the campaign' : null)
  const steps = useMemo((): TimelineStep[] => (read?.history ?? []).map((h, i) => { const by = ownerWord(h.by), now = list.find((x) => x.id === h.wordId), back = h.what === 'added' ? (now ? () => run(`h${i}`, () => drop([now.id], now.term, now)) : null) : list.some((x) => x.term === h.term && x.match === h.match && x.market === h.market && x.campaign?.id === h.campaign?.id) ? null : () => run(`h${i}`, () => add([asNew(h)])); return { key: h.id, at: h.at, tone: h.what === 'added' ? 'success' : 'warning', label: `${by === 'Nobody' ? 'Somebody' : by} ${h.what === 'added' ? 'protected' : 'took the protection away from'} “${h.term}”`, detail: `${HOW[h.match]}, ${placeOf(h).replace('Everywhere', 'everywhere')}${h.reason ? `. ${h.reason}` : ''}`, ...(back ? { action: <Button size="xs" heldReason={held ?? wait} onClick={() => void back()}><Undo2 size={12} aria-hidden /> Take back</Button> } : {}) } }), [read, held, busy]) // eslint-disable-line react-hooks/exhaustive-deps
  const line = said && <div className="ads-h-news"><Banner tone={said.tone} title={<Wraps>{said.title}</Wraps>} onDismiss={() => setSaid(null)} action={said.back && <Button size="sm" heldReason={wait} onClick={() => void run('back', said.back!)}><Undo2 size={13} aria-hidden /> Take back</Button>}>{said.no.length ? said.no.map((x) => <span key={x} className="no">{x}</span>) : said.tone === 'success' ? 'It counts at once. Nothing goes to the shop.' : undefined}</Banner></div>
  const asked = ask ? list.find((x) => x.id === ask) ?? null : null, mine = asked ? keeps.get(asked.id) ?? [] : []
  return (
    <DetailModal open fixedHeight onClose={onClose} title="Protected words" subtitle="Nexus never blocks a search with one of these words, and never pauses such a keyword. This holds for rules, the Brain and Claude." activeTab={tab} onTabChange={(x) => onTab(x as SafeTab)} tabs={[{ id: 'words', label: 'Words', count: read ? list.length : undefined }, { id: 'kept', label: 'Kept safe now', count: safe?.length }, { id: 'history', label: 'History' }]}
      footer={<><Later>The same list as in <AdsLink className="ads-link" href={tabHref('limits')}>Ads settings, Limits</AdsLink>.</Later><span className="ads-grow" /><Button variant="primary" onClick={onClose}>Done</Button></>}>
      {error && !read ? <NotRead what="The protected words" onRetry={() => void again()}>They protect as before. {error}</NotRead> : !read ? <ReadingRows label="the protected words" n={5} /> : tab === 'words' ? <div className="ads-col ads-gap">
        {!held && <form className="ads-n-add" onSubmit={(e) => { e.preventDefault(); if (noAdd) return; void run('add', () => add(names.map((term) => ({ term, matchType: how, marketplace: place === 'all' || place === 'one' ? null : place, campaignId: place === 'one' ? camp : null, reason: why.trim() || null })))).then((s) => { if (s.tone === 'success') { setTyped(''); setWhy('') } }) }}>
          <Field label="Add a word"><Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="One word, or many with a comma" data-autofocus /></Field>
          <Field label="It protects"><Listbox value={how} onChange={(v) => setHow(v as ProtectedWord['match'])} options={(Object.keys(HOW) as ProtectedWord['match'][]).map((v) => ({ value: v, label: HOW[v] }))} /></Field>
          <Field label="Where"><Listbox value={place} onChange={setPlace} options={[{ value: 'all', label: 'Everywhere' }, ...markets.map((m) => ({ value: m, label: marketName(m) })), ...(camps.length ? [{ value: 'one', label: 'One campaign…' }] : [])]} /></Field>
          {place === 'one' && <Field label="Which campaign"><Listbox value={camp} onChange={setCamp} placeholder="Pick a campaign" searchable options={camps.map((c) => ({ value: c.id, label: c.name }))} /></Field>}
          <Field label="Why (only for you)"><Input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Main word" maxLength={200} /></Field>
          <span className="ads-n-go"><Button type="submit" variant={names.length ? 'primary' : undefined} heldReason={noAdd}><Swap icon={<Plus size={14} aria-hidden />} now={busy === 'add' ? 'Saving…' : names.length > 1 ? `Protect ${names.length}` : 'Protect'} all={['Protect 88', 'Saving…']} /></Button></span>
        </form>}
        {asked && <Banner tone="warning" title={<Wraps>{`Remove “${asked.term}”?`}</Wraps>} action={<span className="ads-row"><Button size="sm" onClick={() => setAsk(null)}>Keep it</Button><Button size="sm" variant="danger" heldReason={held ?? wait} onClick={() => { const w = asked; setAsk(null); void run(w.id, () => drop([w.id], w.term, w)) }}>Remove</Button></span>}>Then a rule may ask you to block searches with it, and a rule that works alone may block them.{mine.length ? ` It keeps ${searches(mine.length)} safe now${money(mine) ? `, ${money(mine)}` : ''}.` : ''}</Banner>}
        {line}
        {list.length ? <SummaryTable label="Protected words" density="roomy" stackOnPhone columns={['Word', 'Why', 'Protects', 'Where', 'Added by', 'Keeps safe now', '']} widths={['16%', '13%', '15%', undefined, '14%', '14%', '106px']} align={[undefined, undefined, undefined, undefined, undefined, undefined, 'right']} rows={sorted.map((x) => { const k = keeps.get(x.id) ?? []; return { id: x.id, cells: [<b key="w" className="ads-h-wrap">{x.term}</b>, <span key="y" className="ads-h-wrap">{x.reason ?? '–'}</span>, HOW[x.match], <span key="p" className="ads-h-wrap">{placeOf(x)}</span>, <span key="b" className="ads-two-line ads-h-long"><span>{ownerWord(x.by).replace('Nobody', 'Not known')}</span><em>{dayWords(x.at)}</em></span>, !safe ? '…' : k.length ? <span key="k" className="ads-h-wrap">{searches(k.length)}{money(k) ? `, ${money(k)}` : ''}</span> : <span key="k" className="ads-muted">Nothing now</span>, ask === x.id ? <Tag key="r" tone="warning">Remove it?</Tag> : <Button key="r" size="sm" heldReason={held ?? wait} aria-label={`Remove ${x.term}`} onClick={() => setAsk(x.id)}>Remove…</Button>] } })} />
          : <Banner tone="warning" title="You have no protected words yet">Give Nexus your brand and your product names first. Then no rule can block them.</Banner>}
        {read.old.length > 0 && <Disclosure summary={`Old words that do nothing (${read.old.length})`}><p className="ads-sub">They were stored as “always block”. Nothing ever used them. You can remove them: nothing changes.</p><SummaryTable label="Old words" density="roomy" stackOnPhone columns={['Word', 'Added by', '']} widths={['46%', undefined, '106px']} align={[undefined, undefined, 'right']} rows={read.old.map((x) => ({ id: x.id, cells: [<span key="w" className="ads-h-wrap">{x.term}</span>, `${ownerWord(x.by).replace('Nobody', 'Not known')}, ${dayWords(x.at)}`, <Button key="b" size="sm" heldReason={held ?? wait} aria-label={`Remove ${x.term}`} onClick={() => void run(x.id, () => drop([x.id], x.term))}>Remove</Button>] }))} /></Disclosure>}
      </div> : tab === 'kept' ? <div className="ads-col ads-gap"><News t={t} />
        {!safe ? <ReadingRows label="what they keep safe" /> : !safe.length ? <Banner tone="info" title="They keep nothing safe now">A search stands here when it would be waste, but one of your words is in it.</Banner> : <>
          <Banner tone="info" title={`${searches(safe.length)} would be waste, but a protected word keeps ${safe.length === 1 ? 'it' : 'them'} safe`}>{money(safe) ? `Together they cost ${money(safe)} in ${safe[0]!.w.test.windowDays} days and sold nothing.` : 'They sold nothing.'}</Banner>
          <SummaryTable label="Kept safe" density="roomy" stackOnPhone columns={['Search', 'It cost', 'Kept safe by', '']} widths={[undefined, '114px', '20%', '36%']} align={[undefined, 'right', undefined, 'right']} rows={safe.map((r) => { const a = t.acts[r.id]; return { id: r.id, cells: [<span key="q" className="ads-two-line ads-h-long"><b><Button variant="link" size="xs" inline wrap onClick={() => onRow(r.id)}>{nameOf(r.w)}</Button></b><em>{r.w.campaign.name}</em></span>, cash(r.w, r.w.d?.spendCents), <span key="s" className="ads-h-wrap">{r.w.protection?.terms.map((x) => `“${x.term}”`).join(', ') ?? '–'}</span>, a ? <span key="b" className="ads-sub">{a.words}</span> : <span key="b" className="ads-row ads-n-right"><Button size="sm" heldReason={held} onClick={() => void t.skip([r], 30, true)}>Keep safe, 30 days</Button><Button size="sm" heldReason={held ?? freeHeld ?? freeHeldOf(r)} onClick={() => onFree([r])}>Remove and block…</Button></span>] } })} />
          <p className="ads-sub">“Keep safe” takes the search out of this list for 30 days. The protection stays.</p></>}
      </div> : <div className="ads-col ads-gap">{line}{steps.length ? <Timeline label="History" steps={steps} /> : <p className="ads-sub">Nobody changed the list yet, as far as Nexus knows.</p>}</div>}
    </DetailModal>
  )
}
