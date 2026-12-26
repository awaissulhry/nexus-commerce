'use client'

/** Analytics › We against ourselves: the searches where two running campaigns show the same product, who stays, who goes, and what the second one cost. */
import { useMemo, useRef, useState } from 'react'
import { Ban, Swords } from 'lucide-react'
import type { AdsClash, AdsClashesAnswer } from '@nexus/shared/ads-insight'
import { Banner, EmptyState, type MenuItemDef } from '@/design-system/components'
import { Tiles } from '../_parts/money/Tiles'
import type { ColDef } from '@/design-system/grid'
import type { FilterDimension } from '@/design-system/patterns'
import { Button, Tag } from '@/design-system/primitives'
import { marketName } from '../_frame'
import { Card } from '../_parts/Card'
import { ListCard } from '../_parts/ListCard'
import { NotRead, ReadingLines } from '../_parts/states'
import { listOf, sumWords } from '../_today/values'
import type { AddressChange } from '../_today/useAddress'
import { count, money } from '../campaigns/_manager/format'
import type { Read } from '../campaigns/_manager/read'
import { ActCell, NewsLine, Two } from '../rules-automation/_searches/parts'
import { plural } from '../rules-automation/_searches/words'
import { matchWord } from '../rules-automation/keyword-tracker/bidLines'
import { ClashWindow, StopAllWindow } from './ClashWindow'
import { asleepOf, canStop, CLEAR, goOf, searchText, secondOf, sideWords, stayOf } from './clash'
import type { ClashActs, ClashKind } from './useClashActs'

const cell = 'nds-ag-cell', KINDS = ['clear', 'look', 'unknown'] as const
interface Hands { acts: ClashActs['acts']; many: boolean; open: (c: AdsClash) => void; leave: (c: AdsClash) => void; held: string | null }
type Cell = { data: AdsClash }
const under = (c: AdsClash, many: boolean) => [many && marketName(c.market), c.product?.name ?? 'Product not known', matchWord(c.match).toLowerCase()].filter(Boolean).join(' · ')
const colsOf = (h: { current: Hands }): ColDef<AdsClash>[] => [
  { colId: 'word', headerName: 'Buyers search', flex: 1.1, minWidth: 220, valueGetter: (p) => p.data?.word, cellRenderer: ({ data: c }: Cell) => <Two a={c.word} b={under(c, h.current.many)} /> },
  { colId: 'stay', headerName: 'Stays: it sells better', flex: 1, minWidth: 220, cellClass: cell, valueGetter: (p) => (p.data ? stayOf(p.data).campaign.name : ''), cellRenderer: ({ data: c }: Cell) => <Two a={stayOf(c).campaign.name} b={sideWords(stayOf(c), c.currency)} /> },
  { colId: 'go', headerName: 'Goes: it costs more', flex: 1, minWidth: 220, cellClass: cell, valueGetter: (p) => (p.data ? goOf(p.data)[0]?.campaign.name : ''), cellRenderer: ({ data: c }: Cell) => { const go = goOf(c); return go[0] ? <Two a={go[0].campaign.name} b={`${sideWords(go[0], c.currency)}${go.length > 1 ? `, and ${go.length - 1} more` : ''}`} /> : null } },
  { colId: 'cost', headerName: 'It cost', width: 120, type: 'rightAligned', headerTooltip: 'What the campaigns that go cost on this search in 30 days', valueGetter: (p) => (p.data ? secondOf(p.data) : null), cellRenderer: ({ data: c }: Cell) => <Two right a={secondOf(c) === null ? 'Hidden' : money(secondOf(c), c.currency)} b="30 days" /> },
  { colId: 'clear', headerName: 'How clear', width: 150, cellClass: cell, valueGetter: (p) => (p.data ? CLEAR[p.data.clear].word : ''), cellRenderer: ({ data: c }: Cell) => { const a = h.current.acts[c.id]; return a ? <ActCell act={a} /> : <Tag tone={CLEAR[c.clear].tone}>{CLEAR[c.clear].word}</Tag> } },
  { colId: 'do', headerName: 'Do it', width: 176, sortable: false, cellClass: cell, valueGetter: (p) => p.data?.clear, cellRenderer: ({ data: c }: Cell) => <Button size="sm" variant={c.clear === 'clear' ? 'tonal' : undefined} heldReason={h.current.acts[c.id]?.busy ? 'One moment…' : c.clear === 'unknown' ? h.current.held : null} onClick={() => (c.clear === 'unknown' ? h.current.leave(c) : h.current.open(c))}>{c.clear === 'unknown' ? 'Leave it so' : <><Ban size={13} aria-hidden /> {c.clear === 'clear' ? 'Stop the second…' : 'Look…'}</>}</Button> },
]

export function Ours({ q, put, read, names, t, held }: { q: URLSearchParams; put: (change: AddressChange, step?: boolean) => void; read: Read<AdsClashesAnswer>; names: readonly string[]; t: ClashActs; held: string | null }) {
  const a = read.data, openId = q.get('open'), [kinds, setKinds] = useState<string[]>([]), [products, setProducts] = useState<string[]>([]), [two, setTwo] = useState(false), [asleep, setAsleep] = useState(false), [left, setLeft] = useState(false), [all, setAll] = useState<AdsClash[] | null>(null), order = useRef<() => string[]>(() => [])
  const many = (a?.totals.length ?? 0) > 1, hands = useRef<Hands>(null!); hands.current = { acts: t.acts, many, held, open: (c) => put({ open: c.id }, true), leave: (c) => void t.leave([c], !c.left) }
  const cols = useMemo(() => colsOf(hands), [t.acts, many, held]), clashes = a?.clashes ?? null // eslint-disable-line react-hooks/exhaustive-deps
  const counted = useMemo(() => clashes?.filter((c) => left === !!c.left) ?? null, [clashes, left]), shown = useMemo(() => counted?.filter((c) => (!kinds.length || kinds.includes(c.clear)) && (!products.length || products.includes(c.product?.name ?? '')) && (!two || c.portfolios > 1) && (!asleep || asleepOf(c).length > 0)) ?? null, [counted, kinds, products, two, asleep])
  if (read.error && !a) return <NotRead what="Your campaigns against each other" onRetry={() => read.again()}>Your ads go on as before. {read.error}</NotRead>
  if (!a) return <><ReadingLines rows={2} label="the numbers" /><ReadingLines rows={8} label="the searches" /></>
  if (!a.clashes.length) return <Card title="We against ourselves"><EmptyState icon={<Swords size={24} aria-hidden />} title="No two of your campaigns want the same buyer here" description={`${listOf(names)}: nothing to repair. Two different products may use the same search, that is fine.`} /></Card>

  const total = a.totals.reduce((x, m) => ({ clashes: x.clashes + m.clashes, clear: x.clear + m.clear, campaigns: x.campaigns + m.campaigns, two: x.two + m.twoPortfolios }), { clashes: 0, clear: 0, campaigns: 0, two: 0 }), nLeft = a.clashes.filter((c) => c.left).length, clear = a.clashes.filter((c) => c.clear === 'clear' && !c.left && !t.acts[c.id])
  const hidden = a.totals.every((m) => m.secondCents === undefined), sums = (k: 'secondCents' | 'spentCents') => sumWords(a.totals.map((m) => ({ cents: m[k] ?? 0, currency: m.currency }))), one = openId ? a.clashes.find((c) => c.id === openId) ?? null : null
  const flip = (k: string) => setKinds((x) => (x.length === 1 && x[0] === k ? [] : [k]))
  const filters: FilterDimension[] = [{ key: 'clear', label: 'How clear', kind: 'multiselect', value: kinds, onChange: setKinds, options: KINDS.map((k) => ({ value: k, label: CLEAR[k].word, count: counted!.filter((c) => c.clear === k).length })) }, { key: 'prod', label: 'Product', kind: 'multiselect', value: products, onChange: setProducts, options: [...new Set(counted!.flatMap((c) => c.product?.name ?? []))].sort((x, y) => x.localeCompare(y)).map((p) => ({ value: p, label: p })) }]
  const more: FilterDimension[] = [{ key: 'pf', label: 'Only over two portfolios', kind: 'toggle', value: two, onChange: setTwo }, { key: 'sleep', label: 'With more campaigns that are off', kind: 'toggle', value: asleep, onChange: setAsleep }, ...(nLeft || left ? [{ key: 'left', label: `Those you left so (${nLeft})`, kind: 'toggle' as const, value: left, onChange: setLeft }] : [])]
  const menu = (c: AdsClash): MenuItemDef[] => [{ id: 'o', label: 'Open', onSelect: () => put({ open: c.id }, true) }, { id: 'c', label: 'Change who stays…', disabled: !!canStop(c), description: canStop(c) ?? undefined, onSelect: () => put({ open: c.id }, true) }, { id: 'n', label: c.left ? 'Count it again' : 'Leave it so', disabled: !!held || a.leftUnread, description: held ?? (a.leftUnread ? 'What you left so could not be read' : c.left ? undefined : 'It leaves this list. Nothing changes at Amazon'), onSelect: () => void t.leave([c], !c.left) }]
  return (
    <>
      {read.error && <NotRead what="The newest numbers" onRetry={() => read.again()}>These are the ones from before. {read.error}</NotRead>}
      <Tiles metrics={[
        { label: 'Searches with two of your ads', value: count(total.clashes), accent: 'var(--nds-warning)', hint: `same product, ${plural(total.campaigns, 'campaign')}`, onClick: () => { setKinds([]); setTwo(false) }, active: !kinds.length && !two },
        { label: 'Clear cases', value: count(total.clear), accent: 'var(--nds-success)', hint: 'the second one only costs', onClick: () => flip('clear'), active: kinds.length === 1 && kinds[0] === 'clear' },
        { label: 'Went to the second one', value: hidden ? 'Hidden' : sums('secondCents'), accent: 'var(--nds-primary)', hint: hidden ? 'You need the permission to see money' : `of ${sums('spentCents')} on these searches. Not all of it is lost.` },
        { label: 'In two portfolios', value: count(total.two), accent: 'var(--nds-warning)', hint: 'one product, two places', onClick: () => setTwo((x) => !x), active: two },
      ]} />
      {a.read < a.days && <Banner tone="info" title={a.read ? `Numbers of ${plural(a.read, 'day')} of the last ${a.days}` : 'No numbers of keywords yet'}>{a.read ? 'Amazon has not sent the other days, so a campaign can look quieter than it is.' : 'So nobody can say which campaign is better. Nothing is clear until they come.'}</Banner>}
      {!openId && !all && <NewsLine<AdsClash, ClashKind> t={t} />}
      <ListCard<AdsClash> noun="searches" one="search" rows={shown} total={counted!.length} cols={cols} kind="two-line" remember="analytics-ours" searchWords="Search a word" searchIn={searchText} filters={filters} more={more} onClear={() => { setKinds([]); setProducts([]); setTwo(false); setAsleep(false); setLeft(false) }}
        actions={<Button size="sm" variant="primary" heldReason={held ?? (clear.length ? null : 'No clear one is left')} onClick={() => setAll(clear)}><Ban size={13} aria-hidden /> Stop all {clear.length} clear ones…</Button>}
        bulk={(picked) => { const can = picked.filter((c) => c.clear === 'clear' && !t.acts[c.id]); return <><Button size="sm" variant="primary" heldReason={held ?? (can.length ? null : 'None of them is clear: open them one by one')} onClick={() => setAll(can)}><Ban size={13} aria-hidden /> Stop the second in {can.length}…</Button><Button size="sm" heldReason={held ?? (a.leftUnread ? 'What you left so could not be read' : null)} onClick={() => void t.leave(picked, !left)}>{left ? 'Count them again' : 'Leave them so'}</Button></> }}
        rowMenu={menu} rowMenuName={(c) => `More for ${c.word}`} cardSub={(c) => under(c, many)} onOpen={(c) => put({ open: c.id }, true)} order={order}
        nothing={<EmptyState icon={<Swords size={28} aria-hidden />} title="No search fits" description="Take a filter away to see the others." />} />
      <p className="ads-sub">Two different products may use the same search. That is fine and is not shown here. The most money stands first.</p>
      {all && <StopAllWindow list={all} t={t} held={held} onClose={() => setAll(null)} />}
      {one && <ClashWindow key={one.id} c={one} t={t} held={held} nav={{ ids: order.current(), current: one.id, onGo: (id) => put({ open: id }), noun: 'search' }} onLeave={() => { put({ open: null }); void t.leave([one], !one.left) }} onClose={() => put({ open: null })} />}
      {openId && !one && <Banner tone="info" title="This one is not there any more" onDismiss={() => put({ open: null })}>These campaigns do not meet in this search now, or it is in a market you did not choose.</Banner>}
    </>
  )
}
