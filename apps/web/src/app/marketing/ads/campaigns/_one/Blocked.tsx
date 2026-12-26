'use client'

/** The blocked words and products of a campaign or an ad group: who blocked them, since when, and what they cost before. */
import { useMemo, useState } from 'react'
import { Ban, Download, Plus } from 'lucide-react'
import type { AdsManagerCampaignLine } from '@nexus/shared/ads-manager'
import type { AdsOneBlocked, AdsOneBlockedAnswer } from '@nexus/shared/ads-one'
import { EmptyState, ToolbarButton } from '@/design-system/components'
import type { FilterDimension } from '@/design-system/patterns'
import { Button } from '@/design-system/primitives'
import { isEbay, shopHeldWhy } from '../_manager/changes'
import { build, type Col } from '../_manager/columns'
import { act, attrs, h, muted, tag, type Draw, nameWords } from '../_manager/dom'
import { DASH, count, dayWords, money } from '../_manager/format'
import { MATCH_WORDS, SETTER_WORDS } from '../_manager/levels'
import { ManagerList } from '../_manager/ManagerList'
import { NotRead, Reading } from '../_manager/parts'
import { useAgain, useRead } from '../_manager/read'
import { RowMenu, type MenuAt } from '../_manager/RowMenu'
import type { BlockedRow, Row } from '../_manager/rows'
import { stamp } from '../_manager/stamps'
import type { ManagerView } from '../_manager/view'
import type { Outcome } from '../_manager/send'
import type { BlockDo } from './plans'
import { BlockDoWindow } from './windows/SmallQuestions'
import { plainWords } from '../../_shared/serverWords'
import { NEEDS_MONEY } from '../../_shared/whole'

const of = (f: (b: AdsOneBlocked, r: BlockedRow) => ReturnType<Draw<Row>>): Draw<Row> => (r) => (r.kind === 'blocked' ? f(r.blocked, r) : null)
const value = (f: (b: AdsOneBlocked) => string | number | null) => (r: Row) => (r.kind === 'blocked' ? f(r.blocked) : null)
const whoOf = (b: AdsOneBlocked): string => (!b.by ? DASH : b.by === 'claude' ? 'Claude' : SETTER_WORDS[b.by])
function columns(phone: boolean, inGroup: boolean, ebay: boolean): Col[] {
  return build([
    { id: 'name', head: 'Word or product', width: 260, flex: true, value: value((b) => `${b.word}|${b.status}`), draw: of((b) => h('span', 'am-lv', nameWords(b.word), b.status === 'paused' && tag('warning', 'Block is paused'), b.status === 'archived' && tag('neutral', 'Shows again'))) },
    { id: 'match', head: 'Match', width: 100, value: value((b) => MATCH_WORDS[b.match] ?? b.match), draw: of((b) => MATCH_WORDS[b.match] ?? b.match) },
    { id: 'where', head: 'Where', width: 170, hide: inGroup, value: value((b) => b.where.name), draw: of((b) => (b.where.kind === 'campaign' ? 'Whole campaign' : attrs(h('span', '', b.where.name), { title: b.where.name }))) },
    { id: 'who', head: 'Blocked by', width: 130, value: value(whoOf), draw: of((b) => (b.by ? tag(b.by === 'person' ? 'neutral' : 'info', whoOf(b)) : muted(DASH, 'Nexus does not know: it came from the shop'))) },
    { id: 'since', head: 'Since', width: 110, value: value((b) => b.since), draw: of((b) => (b.since ? dayWords(b.since.slice(0, 10)) : muted(DASH, 'The shop does not say it'))) },
    ...(ebay ? [] : [
      { id: 'clicks', head: 'Clicks before', width: 130, right: true, hint: 'In the 90 days before it was blocked', value: value((b) => b.before?.clicks ?? null), draw: of((b) => (b.before ? h('span', 'am-num', count(b.before.clicks)) : muted(DASH, 'The shop gave no number for it'))) },
      { id: 'cost', head: 'Money it cost', width: 134, right: true, hint: 'In the 90 days before it was blocked', value: value((b) => b.before?.spendCents ?? null), draw: of((b: AdsOneBlocked, r: BlockedRow) => (b.before && b.before.spendCents === undefined ? muted(DASH, NEEDS_MONEY) : b.before ? h('span', 'am-num', money(b.before.spendCents, r.currency)) : muted(DASH, 'The shop gave no number for it'))) },
    ]),
    { id: 'shop', head: 'At the shop', width: 130, value: value((b) => b.shop), draw: of((b) => (b.shop === 'arrived' ? tag('positive', 'Arrived') : tag('danger', 'Refused', plainWords(b.why) || 'It blocks nothing: the shop did not take it'))) },
    { id: 'actions', head: '', width: 56, pin: 'right', value: value((b) => b.id), draw: of((b) => attrs(act(stamp('more'), 'menu', `More for ${b.word}`), { 'aria-haspopup': 'menu' })) },
  ], phone, { sort: 'name', dir: 'asc' })
}

export function Blocked({ stamp, line, group, view, set, phone, groups, onAdd, onChanged }: { stamp?: number; line: AdsManagerCampaignLine; group: string | null; view: ManagerView; set: (v: Partial<ManagerView>) => void; phone: boolean; groups: ReadonlyArray<{ id: string; name: string }>; onAdd: () => void; onChanged: (o: readonly Outcome[]) => void }) {
  const ebay = isEbay(line), held = shopHeldWhy(line), read = useRead<AdsOneBlockedAnswer>(`/advertising/one/blocked?${new URLSearchParams(group ? { group } : { campaign: line.id })}`)
  useAgain(read, stamp)
  const [pick, setPick] = useState<Record<string, string[]>>({}), [ticked, setTicked] = useState<Row[]>([]), [menu, setMenu] = useState<MenuAt<Row> | null>(null), [open, setOpen] = useState<{ to: BlockDo; words: AdsOneBlocked[] } | null>(null), [page, setPage] = useState(1), [widths, setWidths] = useState<Record<string, number>>({})
  const cols = useMemo(() => columns(phone, !!group, ebay), [phone, group, ebay])
  const all = useMemo(() => (read.data?.lines ?? []).map((b): BlockedRow => ({ kind: 'blocked', key: `blocked:${b.id}`, name: b.word, blocked: b, currency: read.data!.currency })), [read.data])
  const rows = useMemo(() => { const q = view.q.trim().toLowerCase(); return all.filter(({ blocked: b }) => (!q || b.word.toLowerCase().includes(q)) && (!pick.group?.length || (b.where.kind === 'group' ? pick.group.includes(b.where.id) : pick.group.includes('all'))) && (!pick.match?.length || pick.match.includes(b.match)) && (!pick.block?.length || pick.block.includes(b.status)) && (!pick.shop?.length || pick.shop.includes(b.shop))) }, [all, view.q, pick])
  if (read.error && !read.data) return <NotRead what="The blocked words" why={read.error} again={() => read.again()} />
  if (!read.data) return <Reading label="the blocked words" />
  const chip = (key: string, label: string, options: Array<[string, string]>): FilterDimension => ({ key, label, kind: 'multiselect', value: pick[key] ?? [], options: options.map(([value, l]) => ({ value, label: l })), onChange: (v) => { setPick((p) => ({ ...p, [key]: v })); setPage(1); setTicked([]) } })
  const on = Object.values(pick).filter((v) => v.length).length, words = ticked.flatMap((r) => (r.kind === 'blocked' ? [r.blocked] : [])), n = words.length, size = 100, pages = Math.max(1, Math.ceil(rows.length / size)), at = Math.min(page, pages)
  const why = held ?? (ebay ? 'Nexus cannot take a blocked word of eBay away yet. Do it in Seller Hub' : null)
  const ask = (to: BlockDo, list: AdsOneBlocked[]) => setOpen({ to, words: list })
  const add = <Button size="sm" variant="primary" heldReason={held ?? undefined} onClick={onAdd}><Plus size={14} aria-hidden /> Block words</Button>
  const items = (b: AdsOneBlocked) => { const off = why ? { disabled: true, description: why } : b.status === 'archived' ? { disabled: true, description: 'It is gone already' } : {}; return [b.status === 'paused' ? { id: 'a', label: 'Block again…', onSelect: () => ask('again', [b]), ...off } : { id: 'p', label: 'Pause the block…', onSelect: () => ask('pause', [b]), ...off }, { id: 'x', label: 'Let it show again…', onSelect: () => ask('let', [b]), ...off }] }
  return <>
    {read.error && <NotRead what="The newest blocked words" why={read.error} again={() => read.again()} />}
    <ManagerList
      noun={rows.length === 1 ? 'blocked word' : 'blocked words'} total={rows.length} rows={rows.slice((at - 1) * size, at * size)} totals={[]} cols={cols} phone={phone} search={{ words: 'Search a blocked word', value: view.q, onChange: (q) => { set({ q }); setPage(1) } }}
      filters={{ chips: [...(!group && groups.length > 1 ? [chip('group', 'Ad group', [['all', 'The whole campaign'], ...groups.map((g) => [g.id, g.name] as [string, string])])] : []), chip('match', 'Match', [['exact', 'Exact'], ['phrase', 'Phrase'], ...(ebay ? [] : [['product', 'Product'] as [string, string]])]), ...(ebay ? [] : [chip('block', 'Block', [['on', 'On'], ['paused', 'Paused']])]), chip('shop', 'At the shop', [['arrived', 'Arrived'], ['refused', 'Refused']])], more: [], on, onClear: () => { setPick({}); set({ q: '' }) } }}
      tools={<><ToolbarButton icon={<Download size={14} />} label="Download these words" onClick={() => save(rows)} />{add}</>} sort={{ sort: 'name', dir: 'asc', onChange: () => {} }} page={{ number: at, pages, size, hide: pages === 1, onPage: setPage, onSize: () => {} }}
      picked={{ rows: ticked, all: false, onChange: setTicked, bar: n > 0 && <><b className="am-picked">{n} picked</b><Button size="sm" heldReason={why ?? undefined} onClick={() => ask('let', words)}>Let {n} show again…</Button>{!ebay && <><Button size="sm" heldReason={why ?? undefined} onClick={() => ask('pause', words)}>Pause the block…</Button><Button size="sm" heldReason={why ?? undefined} onClick={() => ask('again', words)}>Block again…</Button></>}<Button size="sm" variant="link" onClick={() => setTicked([])}>Clear</Button></> }}
      onAct={(what, row, el) => { if (what === 'menu') setMenu({ row, at: el.getBoundingClientRect(), el }) }} onOpen={() => {}} waiting={read.waiting} widths={widths} onWidth={(id, w) => setWidths((x) => ({ ...x, [id]: w }))} redraw={NOTHING}
      state={rows.length ? undefined : <EmptyState icon={<Ban size={22} />} title={all.length ? 'No blocked word fits these filters' : 'No blocked words'} description={all.length ? `${count(all.length)} are here. Your filters hide them all.` : 'Your ads may show for every search. Block what costs and never sells.'} action={all.length ? <Button size="sm" onClick={() => { setPick({}); set({ q: '' }) }}>Show all</Button> : undefined} />}
    />
    {read.data.total > read.data.lines.length && <p className="am-help"><span>The first {count(read.data.lines.length)} of {count(read.data.total)} are shown. Search for the others.</span></p>}
    {menu && menu.row.kind === 'blocked' && <RowMenu key={menu.row.key} at={menu.at} el={menu.el} name={menu.row.name} items={items(menu.row.blocked)} onNavigate={() => {}} onClose={() => setMenu(null)} />}
    {open && <BlockDoWindow to={open.to} words={open.words} line={line} onClose={() => { setOpen(null); setTicked([]) }} onChanged={(o) => { read.again(); onChanged(o) }} />}
  </>
}
/** The list as a file, with what the filters show. */
function save(rows: readonly BlockedRow[]) {
  const cell = (x: string | number | null | undefined) => `"${String(x ?? '').replace(/"/g, '""')}"`
  const lines = [['Word or product', 'Match', 'Where', 'Blocked by', 'Since', 'Clicks before', 'Money it cost', 'Block', 'At the shop'], ...rows.map(({ blocked: b, currency }) => [b.word, MATCH_WORDS[b.match] ?? b.match, b.where.kind === 'campaign' ? 'Whole campaign' : b.where.name, whoOf(b), b.since?.slice(0, 10), b.before?.clicks, b.before ? money(b.before.spendCents, currency) : '', b.status === 'on' ? 'On' : b.status === 'paused' ? 'Paused' : 'Over', b.shop === 'arrived' ? 'Arrived' : 'Refused'])]
  const a = document.createElement('a'), url = URL.createObjectURL(new Blob([`\uFEFF${lines.map((l) => l.map(cell).join(',')).join('\r\n')}`], { type: 'text/csv' }))
  a.href = url; a.download = 'blocked-words.csv'; a.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
const NOTHING = { keys: [], stamp: 0 }
