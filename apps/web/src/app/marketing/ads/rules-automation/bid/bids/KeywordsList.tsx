'use client'

/**
 * The view Keywords: every live bid of the chosen places, Amazon and eBay in one list, each with who sets it. One read for
 * the list (`GET /advertising/bids`, the server stops at 5,000), one for eBay; the ideas of Amazon only for the ad groups of
 * the page on screen. While a change is on its way the list asks every few seconds if something moved, else once a minute.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { EmptyState, type MenuItemDef } from '@/design-system/components'
import type { FilterDimension } from '@/design-system/patterns'
import { GridViewsMenu, useGridState, type GridStateKey } from '@/design-system/grid'
import { Button } from '@/design-system/primitives'
import { useNarrow } from '@/design-system/components/useNarrow'
import { usePermission } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { ListCard } from '../../../_parts/ListCard'
import { SaveBar } from '../../../_parts/SaveBar'
import { NotRead } from '../../../_parts/states'
import { latestRead } from '../../../_shared/latestRead'
import { useWriteBlockOf } from '../../../_shell/WriteBlocked'
import type { ScopeFilter } from '../../_shared/scopeFilter/useScopeFilter'
import { KEYWORD_SHOWS, type KeywordShow } from '../address'
import { columnsBefore } from '../_shared/columnsBefore'
import { scopeDims } from '../_shared/scopeDims'
import { readBids, readEbayKeywords } from './bidsApi'
import { autoHeld, gridRowOf, matchWord, normalBid, OWNER_KINDS, type BidGridRow, type BidsAnswer, type OwnerKind } from './bidsModel'
import { ebayKeywordRow, isEbayRow } from './ebayKeywords'
import { columnsFor, keywordColumns, type KeywordDoing, type KeywordRow } from './keywordCells'
import { keeps, noSwitchWhy, SETTER, SHOW_WORDS, showsIt, wordsOf } from './keywordLines'
import { inFlight, inFlightSince } from './liveModel'
import { applyHeld, applyPlan, suggestedCellOf, type SuggestedCell } from './suggestedModel'
import type { BidTasks } from './useBidTasks'
import { useBidsLive, useSuggested } from './useBidsLive'

const KEEP: readonly GridStateKey[] = ['columnSizing', 'columnOrder', 'columnVisibility', 'columnPinning', 'sort']
const BEFORE = { hidden: ['match', 'portfolio', 'changes7d', 'spark', 'clicks', 'orders', 'acos', 'spend', 'maxCpc'], all: ['campaign', 'owner', 'auto', 'bidNow', 'suggested', 'results', 'match', 'portfolio', 'changes7d', 'spark', 'clicks', 'orders', 'spend', 'maxCpc'] }
const NO_HANDS = 'Needs the permission to change bids'
type Page = { show?: string | null; who?: string | null; match?: string | null }

export interface Keywords {
  /** Every row of the choice, before the filters; null while they are read the first time. */
  rows: KeywordRow[] | null
  byId: ReadonlyMap<string, KeywordRow>
  answer: BidsAnswer | null; error: string | null; ebayError: string | null; ebayMore: number
  load: () => Promise<unknown>
  ideaOf: (r: BidGridRow) => SuggestedCell
  /** The rows a person sees now: their ideas are read. */
  seen: (ids: string[]) => void
  version: number
}

/** The rows of the view and all that feeds them. `on` false: nothing is read (the other view is open). */
export function useKeywords({ on, amazon, ebay, market, markets, ebayMarkets, filter, may, openId }: { on: boolean; amazon: boolean; ebay: boolean; market: string; markets: readonly string[] | null; ebayMarkets: readonly string[] | null; filter: ScopeFilter; may: Readonly<Record<string, 'AUTO' | 'MANUAL'>>; openId: string | null }): Keywords {
  const canBids = usePermission('ads.bids.edit'), blockOf = useWriteBlockOf()
  const scope = useMemo(() => ({ market: market !== 'all' ? market : null, markets: market === 'all' ? markets : null, lists: filter.api }), [market, markets, filter.api]), key = `${amazon}|${market}|${markets?.join() ?? ''}|${filter.key}`
  const [answer, setAnswer] = useState<BidsAnswer | null>(null), [error, setError] = useState<string | null>(null), [ebayRows, setEbay] = useState<{ rows: BidGridRow[]; more: number } | null>(null), [ebayError, setEbayError] = useState<string | null>(null), [version, setVersion] = useState(0)
  const [beginRead] = useState(latestRead), [beginEbay] = useState(latestRead), at = useRef(scope); at.current = scope
  const load = useCallback(async () => {
    // Only the newest read shows: one that began before a save or another choice never paints its old bids over the new.
    const current = beginRead()
    try {
      const a = amazon ? await readBids(at.current) : { rows: [], totals: EMPTY }
      if (!current()) return
      setAnswer(a); setError(null); setVersion((n) => n + 1)
    } catch (e) { if (current()) setError((e as Error).message) }
  }, [amazon, beginRead])
  useEffect(() => { if (on) { setAnswer(null); setError(null); void load() } }, [on, key, load])
  // eBay has no portfolio and no product line of the shared filter: with one of them picked its keywords are not in the choice. With eBay alone that filter is not there.
  const wantEbay = on && ebay && !(amazon && filter.active), places = ebayMarkets?.join() ?? null
  const loadEbay = useCallback(async () => {
    const current = beginEbay()
    try {
      const r = await readEbayKeywords(places === null ? null : places.split(','))
      if (!current()) return
      setEbay({ rows: r.lines.map(ebayKeywordRow), more: r.more }); setEbayError(null)
    } catch (e) { if (current()) setEbayError((e as Error).message) }
  }, [places, beginEbay])
  useEffect(() => { if (wantEbay) void loadEbay(); else { beginEbay(); setEbay(null); setEbayError(null) } }, [wantEbay, loadEbay, beginEbay])
  useBidsLive({ scope, scopeKey: key, enabled: on && amazon && !!answer && !error, inFlight: inFlight(answer?.rows ?? [], null), inFlightSince: (first) => inFlightSince(answer?.rows ?? [], first), onMoved: () => void load() })

  const base = useMemo(() => {
    if (!answer) return null
    const mine = answer.rows.map((r) => gridRowOf(r, market)), all = ebayRows ? [...mine, ...ebayRows.rows].sort((a, b) => (b.d7.spend ?? 0) - (a.d7.spend ?? 0)) : mine
    return all.map((r) => ({ ...r, writeBlock: isEbayRow(r) ? null : blockOf([market, r.market]) }))
  }, [answer, ebayRows, market, blockOf])
  const groupOf = useMemo(() => new Map((base ?? []).filter((r) => !isEbayRow(r)).map((r) => [r.targetId, r.adGroup.id])), [base])
  const [ids, setIds] = useState<string[]>([]), seen = useCallback((next: string[]) => setIds((was) => (was.length === next.length && was.every((x, i) => x === next[i]) ? was : next)), [])
  const groups = useMemo(() => [...new Set([...(openId ? [openId] : []), ...ids].flatMap((id) => groupOf.get(id) ?? []))], [ids, openId, groupOf])
  const ideas = useSuggested({ adGroupIds: groups, enabled: on && !!answer, resetKey: key })
  const ideaOf = useCallback((r: BidGridRow): SuggestedCell => (isEbayRow(r) ? r.suggested ?? { kind: 'none', reason: 'eBay gives no idea here' } : suggestedCellOf(ideas.states.get(r.adGroup.id), r.targetId)), [ideas.states, ideas.version]) // eslint-disable-line react-hooks/exhaustive-deps

  // A row is a new object only when something of it changed: with 5,000 rows the grid then draws one ad group, not all.
  const made = useRef(new Map<string, { base: BidGridRow; idea: unknown; pick: string | undefined; hands: boolean; row: KeywordRow }>())
  const rows = useMemo(() => {
    if (!base) return null
    const next = new Map<string, { base: BidGridRow; idea: unknown; pick: string | undefined; hands: boolean; row: KeywordRow }>()
    const out = base.map((b) => {
      const idea = isEbayRow(b) ? null : ideas.states.get(b.adGroup.id) ?? null, pick = may[b.targetId], was = made.current.get(b.targetId)
      const kept = was && was.base === b && was.idea === idea && was.pick === pick && was.hands === canBids ? was : { base: b, idea, pick, hands: canBids, row: { ...b, id: b.targetId, suggested: ideaOf(b), autoOn: pick ? pick === 'AUTO' : b.autoOn, pending: !!pick, autoLock: b.writeBlock ?? autoHeld(b, canBids) } }
      next.set(b.targetId, kept)
      return kept.row
    })
    made.current = next
    return out
  }, [base, ideas.version, ideas.states, may, canBids, ideaOf])
  const byId = useMemo(() => new Map((rows ?? []).map((r) => [r.id, r])), [rows])
  return { rows, byId, answer, error, ebayError, ebayMore: ebayRows?.more ?? 0, load: useCallback(async () => { await Promise.all([load(), wantEbay ? loadEbay() : null]) }, [load, loadEbay, wantEbay]), ideaOf, seen, version }
}
const EMPTY = { bids: 0, shown: 0, owners: { BRAIN: 0, RULE: 0, PLAN: 0, PERSON: 0, ENGINE: 0, NONE: 0 }, nightFloor: 0, changed7d: 0, d7: { clicks: 0, orders: 0 }, truncated: false }

export interface KeywordsListProps {
  k: Keywords; clashes: ReadonlySet<string>
  viewSwitch: { views: { value: string; label: string }[]; view: string; onView: (v: string) => void }
  /** eBay alone is chosen: no column, filter or button that only Amazon has. */
  onlyEbay: boolean
  filter: ScopeFilter; who: OwnerKind[]; shows: KeywordShow[]; match: string[]; q: string
  put: (next: Record<string, string | null>) => void; clearAll: () => void
  tasks: BidTasks; may: Readonly<Record<string, 'AUTO' | 'MANUAL'>>; setMay: (f: (m: Readonly<Record<string, 'AUTO' | 'MANUAL'>>) => Readonly<Record<string, 'AUTO' | 'MANUAL'>>) => void
  open: (id: string, tab?: string) => void; order: { current: () => string[] }
  nothing?: ReactNode
}

/** The lists of the page keep the same room for their count, so the switch of the views stays where it is. */
export const ROOM = ['88,888 keywords', '8,888 of 88,888']
export function KeywordsList(p: KeywordsListProps) {
  const { k } = p, canBids = usePermission('ads.bids.edit'), phone = useNarrow(), rows = k.rows, f = useMemo(() => ({ who: p.who, shows: p.shows, match: p.match }), [p.who, p.shows, p.match])
  const shown = useMemo(() => (rows ? rows.filter((r) => keeps(r, f, p.clashes)) : null), [rows, f, p.clashes])
  const picks = useMemo(() => columnsBefore('ads-bid-bids', BEFORE.hidden, BEFORE.all), []), cols = useMemo(() => columnsFor(keywordColumns(picks), p.onlyEbay), [picks, p.onlyEbay])
  const flip = (list: readonly KeywordRow[], next: 'AUTO' | 'MANUAL') => p.setMay((m) => {
    const out: Record<string, 'AUTO' | 'MANUAL'> = { ...m }
    for (const r of list) { if (r.auto === 'NONE' || !r.auto || r.writeBlock) continue; if (r.auto === next) delete out[r.id]; else out[r.id] = next }
    return out
  })
  const page = useRef<Page>({}); page.current = { show: p.shows.join(',') || null, who: p.who.join(',') || null, match: p.match.join(',') || null }
  const restoring = useRef(false)
  const views = useGridState<Page>({
    // The list of eBay has fewer columns: a memory of its own, so that it never forgets a choice made for the whole list.
    surface: p.onlyEbay ? 'ads-bid-ebay' : 'ads-bid-bids:2', viewsSurface: p.onlyEbay ? 'ads-bid-ebay' : 'ads-bid-bids', landOnLateDefault: true, baseUrl: getBackendUrl(), persistKeys: KEEP, getPageState: () => page.current,
    // A view saved on the page before holds only columns: it leaves the filters as they are.
    applyPageState: (g) => { if (!restoring.current && g && ('show' in g || 'who' in g || 'match' in g)) p.put({ show: g.show ?? null, who: g.who ?? null, match: g.match ?? null }) },
  })
  const saved = useMemo(() => ({ initialState: views.initialState, bind: (api: Parameters<typeof views.bind>[0]) => { restoring.current = true; views.bind(api); restoring.current = false } }), [views])

  const dims = scopeDims(p.filter), all = rows ?? [], owners = useMemo(() => { const n = new Map<OwnerKind, number>(); for (const r of all) n.set(r.owner.kind, (n.get(r.owner.kind) ?? 0) + 1); return n }, [rows]) // eslint-disable-line react-hooks/exhaustive-deps
  const matches = useMemo(() => [...new Set(all.map((r) => matchWord(r.match)))].filter((m) => m !== '—').sort(), [rows]) // eslint-disable-line react-hooks/exhaustive-deps
  const showCounts = useMemo(() => new Map(KEYWORD_SHOWS.map((s) => [s, all.filter((r) => showsIt(r, s, p.clashes)).length])), [rows, p.clashes]) // eslint-disable-line react-hooks/exhaustive-deps
  const list = (key: string, label: string, value: string[], options: Array<{ value: string; label: string; count?: number }>): FilterDimension => ({ key, label, kind: 'multiselect', value, onChange: (v: string[]) => p.put({ [key]: v.join(',') || null }), options })
  const menu = (r: KeywordRow): MenuItemDef[] => {
    const shut = r.writeBlock ?? (canBids ? null : NO_HANDS), held = shut ? { disabled: true, description: shut } : {}, ebay = isEbayRow(r), idea = applyHeld(applyPlan([r], k.ideaOf))
    return [
      { id: 'o', label: 'Why this bid?', onSelect: () => p.open(r.id, 'why') }, { id: 'c', label: 'Change bid…', ...held, onSelect: () => p.tasks.ask({ kind: 'change', rows: [r] }) }, ...(ebay ? [] : [{ id: 'i', label: 'Use Amazon’s idea…', disabled: !!(shut ?? idea), description: shut ?? idea ?? undefined, onSelect: () => p.tasks.ask({ kind: 'change', rows: [r], how: 'idea' }) }]),
      { id: 'h', label: 'History', onSelect: () => p.open(r.id, 'history') }, ...(ebay ? [] : [{ id: 'w', label: 'What if…', onSelect: () => p.open(r.id, 'whatif') }, { id: 'g', label: 'Its goal…', onSelect: () => p.open(r.id, 'goal') }]), { id: 's', separator: true as const },
      r.auto === 'NONE' || !r.auto ? { id: 'l', label: 'Only I set it', disabled: true, description: noSwitchWhy(r) } : { id: 'l', label: r.autoOn ? 'Only I set it' : 'Nexus may set it', disabled: !!r.autoLock, description: r.autoLock ?? undefined, onSelect: () => flip([r], r.autoOn ? 'MANUAL' : 'AUTO') },
    ]
  }
  const handlers = { idea: (r: KeywordRow) => p.tasks.ask({ kind: 'change', rows: [r], how: 'idea' }), mayIdea: canBids ? null : NO_HANDS, onSwitch: canBids ? (r: KeywordRow, on: boolean) => flip([r], on ? 'AUTO' : 'MANUAL') : undefined } satisfies KeywordDoing & Record<string, unknown>
  const draft = Object.keys(p.may).filter((id) => k.byId.has(id)), cut = k.answer?.totals.truncated
  return (<>
    {k.error && k.rows && <NotRead what="The bids" onRetry={() => void k.load()}>You see the bids of before. {k.error}</NotRead>}
    {k.ebayError && <NotRead what="The keywords of eBay" onRetry={() => void k.load()}>{p.onlyEbay ? '' : 'The list shows Amazon only. '}{k.ebayError}</NotRead>}
    {cut && <div className="ads-b-line"><span>You see the <b>5,000 highest bids</b>. Pick a market, a campaign or a product to see the rest.</span></div>}
    {k.ebayMore > 0 && <div className="ads-b-line"><span>You see 2,000 keywords of eBay, those that cost most. {k.ebayMore.toLocaleString('en-GB')} more stand in the <b>Ad Manager</b>.</span></div>}
    <ListCard<KeywordRow> noun="keywords" room={ROOM} unread={!!k.error && !k.rows} rows={k.error && !k.rows ? [] : shown} total={all.length} cols={cols} searchIn={wordsOf} remember="bids" saved={saved} kind="two-line" order={p.order} onSeen={k.seen}
      {...p.viewSwitch} q={p.q} onQ={(q) => p.put({ q: q || null })} onClear={p.clearAll}
      filters={[list('who', 'Who sets it', p.who, OWNER_KINDS.filter((o) => owners.get(o) || p.who.includes(o)).map((o) => ({ value: o, label: SETTER[o], count: owners.get(o) ?? 0 }))), list('show', 'Show', p.shows, KEYWORD_SHOWS.map((s) => ({ value: s, label: SHOW_WORDS[s], count: showCounts.get(s) ?? 0 }))), ...(p.onlyEbay ? [] : [dims.portfolio])]}
      more={[...(p.onlyEbay ? [] : [dims.product, dims.campaign, dims.adGroup]), list('match', 'Match', p.match, matches.map((m) => ({ value: m, label: m })))]}
      handlers={handlers} onOpen={(r) => p.open(r.id)} rowMenu={menu} rowMenuName={(r) => `More for ${r.text}`}
      nothing={k.error && !k.rows ? <NotRead what="The bids" onRetry={() => void k.load()}>{k.error}</NotRead> : p.nothing ?? <EmptyState title={all.length ? 'No keyword here' : 'No live bid here'} description={all.length ? 'Nothing fits your search and your filters.' : 'In the places you picked no keyword is on.'} action={all.length ? <Button size="sm" onClick={p.clearAll}>Clear all</Button> : undefined} />}
      actions={<GridViewsMenu views={views} heldReason={phone ? 'Save a view on a wide screen: a phone has no columns' : null} />}
      bulk={(rs, clear) => {
        const open = rs.filter((r) => !r.writeBlock && normalBid(r) !== null), shut = !canBids ? NO_HANDS : open.length ? null : rs[0]?.writeBlock ?? 'Bids are hidden for you', idea = applyHeld(applyPlan(rs, k.ideaOf)), able = rs.filter((r) => r.auto !== 'NONE' && r.auto && !r.autoLock), none = !canBids ? NO_HANDS : able.length ? null : rs[0]?.autoLock ?? 'No helper is here'
        return <><Button size="sm" variant="primary" heldReason={shut} onClick={() => p.tasks.ask({ kind: 'change', rows: rs })}>Change bid of {rs.length}…</Button>{!p.onlyEbay && <><Button size="sm" heldReason={shut ?? idea} onClick={() => p.tasks.ask({ kind: 'change', rows: rs, how: 'idea' })}>Use Amazon’s idea…</Button><Button size="sm" heldReason={none} onClick={() => { flip(able, 'AUTO'); clear() }}>Nexus may set them</Button><Button size="sm" heldReason={none} onClick={() => { flip(able, 'MANUAL'); clear() }}>Only I set them</Button></>}</>
      }}
      card={{ campaign: { role: 'hidden' } }} cardSub={(r) => `${matchWord(r.match)}, ${r.campaign.name}`} />
    {draft.length > 0 && <SaveBar column="auto" rows={draft} message={<><b>{draft.length} {draft.length === 1 ? 'keyword' : 'keywords'}</b> changed, not saved</>} count={draft.length} applyLabel="Look and save…" onApply={() => p.tasks.ask({ kind: 'may', fromList: true, items: draft.map((id) => ({ row: k.byId.get(id)!, next: p.may[id]! })) })} onDiscard={() => p.setMay(() => ({}))} />}
  </>)
}
