'use client'

/** The cells of the view Keywords, and the pieces its window shares with them: the bid with its small line, who sets it. */
import { CheckCheck, CircleX, Clock, Moon, Send, TriangleAlert, type LucideIcon } from 'lucide-react'
import { DetailPopover, Sparkline } from '@/design-system/components'
import { entityLinksColumn, integerColumn, keepFromGrid, switchColumn, type ColDef } from '@/design-system/grid'
import { Button, Tag, Tooltip } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { AdsLink, ChannelMark } from '../../../_frame'
import { money, moneyText, relWords } from '../_shared/format'
import { acosText, lastChangeWords, matchWord, normalBid, type BidGridRow, type OwnerKind } from './bidsModel'
import { isEbayRow } from './ebayKeywords'
import { goalText } from './goalModel'
import { bidSaid, mayWords, noSwitchWhy, SETTER, setterName, type BidState } from './keywordLines'
import { actionCellKeys, ownerCellKeys, placeCellKeys } from './ownerKeys'
import { suggestedWords } from './suggestedModel'

/** A row of the list: the bid row, its name for the grid, and the pick of "Nexus may" that is not saved yet. */
export interface KeywordRow extends BidGridRow { id: string; pending: boolean }
export interface KeywordDoing { idea: (r: KeywordRow) => void; mayIdea: string | null }

const ICON: Record<BidState, LucideIcon> = { low: Moon, left: TriangleAlert, hour: Clock, wait: Clock, way: Send, arrived: CheckCheck, refused: CircleX }
/** The normal bid, and one small line under it when there is something to know. */
export function BidSaid({ row, only }: { row: BidGridRow; only?: 'line' }) {
  const s = bidSaid(row), Icon = s.state ? ICON[s.state] : null
  return <span className="ads-b-num" data-state={s.state ?? undefined}>{only !== 'line' && <b>{s.bid}</b>}{Icon && <Tooltip label={s.why!} portal><em tabIndex={only === 'line' ? 0 : -1}><Icon size={11} aria-hidden /> {s.line}</em></Tooltip>}</span>
}

const TONE: Record<OwnerKind, 'info' | 'neutral' | 'warning'> = { BRAIN: 'info', RULE: 'info', PLAN: 'info', ENGINE: 'info', PERSON: 'neutral', NONE: 'warning' }
/** Who sets it, by name, and "+2" for the others who write it too. */
export function WhoSets({ row, inline }: { row: BidGridRow; inline?: boolean }) {
  const name = setterName(row), others = row.others
  return (
    <span className="ads-b-who" data-inline={inline}>
      <span><Tag tone={TONE[row.owner.kind]}>{SETTER[row.owner.kind]}</Tag>{others.length > 0 && <DetailPopover trigger={`+${others.length}`} triggerLabel={`Also set by ${others.map((o) => o.name).join(', ')}`} triggerClassName="nds-entitylinks-count" label="Also set by" hoverDelay={150}>
        {({ close }) => <div className="ads-b-pop"><b>Also set by</b><ul>{others.map((o) => <li key={o.key}><Tag tone="info">{SETTER[o.kind]}</Tag>{o.href ? <AdsLink className="ads-link" href={o.href} onClick={() => close()}>{o.name}</AdsLink> : o.name !== 'Engine' && <span>{o.name}</span>}</li>)}</ul><p>{others.some((o) => o.kind === 'PLAN') && 'The plan changes it by the hour and gives the same bid back. '}{others.filter((o) => o.kind === 'RULE').length + Number(row.owner.kind === 'RULE') > 1 && 'Between rules, the upper one in your list goes first.'}</p></div>}
      </DetailPopover>}</span>
      {name && <em>{row.ownerHref ? <AdsLink href={row.ownerHref} data-owner-action="">{name}</AdsLink> : name}</em>}
    </span>
  )
}

/** `api`: the grid gives it to a cell; a card on a phone draws the same cell without it. */
type Cell = { data: KeywordRow; api?: unknown; context?: { current: KeywordDoing } }
const num = 'nds-ag-cell ads-b-r', no = <span className="ads-muted">–</span>
const euro = (p: { value: unknown; data?: KeywordRow }) => (typeof p.value === 'number' && p.data ? money(p.value, p.data.currency) : '')

/** What only Amazon or its helpers say of a keyword. With eBay alone these columns would be empty from top to bottom. */
const OF_AMAZON: ReadonlySet<string> = new Set(['suggested', 'auto', 'portfolio', 'brainAim', 'maxCpc', 'changes7d', 'lastChange', 'spark', 'goal'])
export const columnsFor = (cols: ColDef<KeywordRow>[], onlyEbay: boolean): ColDef<KeywordRow>[] => (onlyEbay ? cols.filter((c) => !OF_AMAZON.has(c.colId ?? '')) : cols)

/** Every column once. The names in `colId` are those of the page before: its saved views and column picks go on working. */
export function keywordColumns(picks: ReadonlyMap<string, boolean>): ColDef<KeywordRow>[] {
  const off = (id: string) => ({ hide: picks.get(id) ?? true }), on = (id: string) => (picks.get(id) ? { hide: true } : {})
  // A cell says more than its value (what became of a bid, the goal under the ACoS): a row that changed is drawn again whole.
  const whole = (c: ColDef<KeywordRow>): ColDef<KeywordRow> => ({ equals: () => false, ...c })
  const quiet = (r: KeywordRow, what: string) => (isEbayRow(r) ? <span className="ads-muted" title={`eBay does not say ${what}`}>–</span> : null)
  return ([
    { colId: 'keyword', headerName: 'Keyword', flex: 1, minWidth: 210, valueGetter: (p) => p.data?.text, cellRenderer: ({ data: r, api }: Cell) => <span className="ads-b-rn"><ChannelMark channel={isEbayRow(r) ? 'ebay' : 'amazon'} size={16} /><span><b>{r.text}</b>{!!api && <em>{r.text.startsWith(matchWord(r.match)) ? 'Automatic group' : matchWord(r.match)}</em>}</span></span> },
    { colId: 'campaign', headerName: 'Campaign, ad group', width: 228, cellClass: 'nds-ag-cell', ...on('campaign'), valueGetter: (p) => (p.data ? `${p.data.campaign.name} · ${p.data.adGroup.name}` : ''), suppressKeyboardEvent: placeCellKeys as ColDef<KeywordRow>['suppressKeyboardEvent'], headerTooltip: 'Enter: the campaign. Shift and Enter: the ad group.', cellRenderer: ({ data: r }: Cell) => <span className="ads-two-line" onClickCapture={keepFromGrid}><AdsLink className="ads-link ads-b-cut" href={r.campaign.href ?? '#'}>{r.campaign.name}</AdsLink><em><AdsLink href={r.adGroup.href ?? '#'}>{r.adGroup.name}</AdsLink></em></span> },
    { colId: 'owner', headerName: 'Who sets it', width: 186, cellClass: 'nds-ag-cell', ...on('owner'), valueGetter: (p) => (p.data ? [SETTER[p.data.owner.kind], setterName(p.data)].filter(Boolean).join(', ') : ''), suppressKeyboardEvent: ownerCellKeys as ColDef<KeywordRow>['suppressKeyboardEvent'], cellRenderer: ({ data: r }: Cell) => <span onClickCapture={keepFromGrid}><WhoSets row={r} /></span> },
    { ...switchColumn<KeywordRow>('autoOn', { header: 'Nexus may', label: (r) => `Nexus may set the bid of ${r.text}`, words: { on: 'Yes', off: 'Only you' }, disabledReason: (r) => r.autoLock ?? null, pending: (r) => r.pending }), colId: 'auto', width: 152, ...on('auto'), cellRendererSelector: (p) => (p.data && (p.data.auto === 'NONE' || !p.data.auto) ? { component: ({ data: r }: Cell) => <Tooltip label={noSwitchWhy(r)} portal><span className="ads-muted" tabIndex={-1}>{mayWords(r)}</span></Tooltip> } : undefined) },
    { colId: 'bidNow', headerName: 'Bid', width: 130, type: 'rightAligned', cellClass: num, ...on('bidNow'), valueGetter: (p) => (p.data ? normalBid(p.data) : null), valueFormatter: euro, headerTooltip: 'Your normal bid. When it is held low now, the small line says so.', cellRenderer: ({ data: r }: Cell) => <BidSaid row={r} /> },
    { colId: 'suggested', headerName: 'Amazon’s idea', width: 158, type: 'rightAligned', cellClass: num, ...on('suggested'), valueGetter: (p) => (p.data?.suggested?.kind === 'bid' ? p.data.suggested.bid.mid ?? null : null), valueFormatter: euro, suppressKeyboardEvent: actionCellKeys as ColDef<KeywordRow>['suppressKeyboardEvent'], cellRenderer: ({ data: r, context: c }: Cell) => <Idea row={r} doing={c?.current} /> },
    { colId: 'acos', headerName: 'ACoS, 7 d', width: 108, type: 'rightAligned', cellClass: num, ...(picks.get('results') ? { hide: true } : {}), valueGetter: (p) => p.data?.d7.acosPct ?? null, valueFormatter: (p) => (typeof p.value === 'number' ? acosText(p.value) : ''), cellRenderer: ({ data: r }: Cell) => { const pct = r.d7.acosPct, own = r.goal?.acosPct; return <span className="ads-b-num">{typeof pct === 'number' ? <span>{Math.round(pct)}%</span> : <span className="ads-muted" title={pct === undefined ? 'Hidden for you' : r.d7.clicks ? 'Clicks, no sale' : 'No click in 7 days'}>{pct === undefined ? '–' : r.d7.clicks ? 'No sale' : 'No click'}</span>}{typeof own === 'number' && <em>goal {own}%</em>}</span> } },
    { ...entityLinksColumn<KeywordRow>('portfolios', { header: 'Portfolio', noun: { one: 'portfolio', many: 'portfolios' }, linkAs: Link }), colId: 'portfolio', width: 150, ...off('portfolio') },
    { colId: 'brainAim', headerName: 'Brain’s bid', width: 118, type: 'rightAligned', cellClass: num, ...off('brainAim'), valueGetter: (p) => p.data?.brainAim ?? null, valueFormatter: euro, cellRenderer: ({ data: r }: Cell) => (typeof r.brainAim === 'number' ? <span className="ads-b-num"><span>{money(r.brainAim, r.currency)}</span>{r.heldBy && <em title={r.heldBy.reason ?? undefined}>held: {r.heldBy.label}</em>}</span> : no) },
    { colId: 'maxCpc', headerName: 'Most a click costs', width: 172, type: 'rightAligned', cellClass: num, ...off('maxCpc'), valueGetter: (p) => p.data?.maxCpc ?? null, valueFormatter: euro, cellRenderer: ({ data: r }: Cell) => quiet(r, 'it') ?? <span title="The bid of now with the highest place of this hour">{moneyText(r.maxCpc, r.currency)}</span> },
    { ...integerColumn<KeywordRow>('changes7d'), colId: 'changes7d', headerName: 'Changes 7 d', width: 128, ...off('changes7d'), valueGetter: (p) => (p.data && !isEbayRow(p.data) ? p.data.changes7d : null) },
    { colId: 'lastChange', headerName: 'Last change', width: 150, cellClass: 'nds-ag-cell', hide: true, valueGetter: (p) => (p.data?.lastChange ? Date.parse(p.data.lastChange.at) : null), valueFormatter: (p) => (p.data ? lastChangeWords(p.data.lastChange, p.data.currency)?.text ?? '–' : ''), headerTooltip: 'The low bids of the night and the way back are left out.', cellRenderer: ({ data: r }: Cell) => { const w = lastChangeWords(r.lastChange, r.currency); return w ? <span className="ads-two-line" title={w.title}><b>{relWords(r.lastChange!.at)}</b><em>{w.text.split(' · ')[0]}, {SETTER[r.lastChange!.by.kind]}</em></span> : <span className="ads-muted" title={isEbayRow(r) ? 'eBay does not say it here' : 'No change in 30 days'}>–</span> } },
    { colId: 'spend', headerName: 'Spend, 7 d', width: 112, type: 'rightAligned', ...off('spend'), valueGetter: (p) => p.data?.d7.spend ?? null, valueFormatter: euro },
    { ...integerColumn<KeywordRow>('d7.clicks'), colId: 'clicks', headerName: 'Clicks, 7 d', width: 112, ...off('clicks') },
    { ...integerColumn<KeywordRow>('d7.orders'), colId: 'orders', headerName: 'Orders, 7 d', width: 116, ...off('orders') },
    { colId: 'spark', headerName: 'Bid, 7 days', width: 126, cellClass: 'nds-ag-cell', sortable: false, ...off('spark'), valueGetter: (p) => p.data?.spark ?? null, valueFormatter: (p) => (p.data?.spark ?? []).map((c) => money(c, p.data!.currency)).join(' '), cellRenderer: ({ data: r }: Cell) => (r.spark?.length ? <Sparkline values={r.spark} label="Bid, 7 days" format={(v) => money(v, r.currency)} /> : no) },
    { colId: 'match', headerName: 'Match', width: 100, cellClass: 'nds-ag-cell', ...off('match'), valueGetter: (p) => matchWord(p.data?.match) },
    { colId: 'goal', headerName: 'Its own goal', width: 150, cellClass: 'nds-ag-cell', hide: true, valueGetter: (p) => (p.data ? goalText(p.data.goal, p.data.currency) : ''), cellRenderer: ({ data: r }: Cell) => { const g = goalText(r.goal, r.currency); return g === '—' ? <span className="ads-muted">{r.auto === 'NONE' ? '–' : 'From campaign'}</span> : <>{g}</> } },
  ] satisfies ColDef<KeywordRow>[]).map(whole)
}

/** The middle of Amazon's idea, its range under it, and "Use" when it is another bid than yours. */
function Idea({ row: r, doing }: { row: KeywordRow; doing?: KeywordDoing }) {
  const s = r.suggested ?? { kind: 'loading' as const }, w = suggestedWords(s, r.currency), low = s.kind === 'bid' ? s.bid.low : null, high = s.kind === 'bid' ? s.bid.high : null
  if (w.mid === null) return <span className="ads-muted" title={w.hint}>{s.kind === 'loading' ? '…' : 'None'}</span>
  return (
    <span className="ads-b-sug" onClickCapture={keepFromGrid}><span className="ads-b-num" title={w.hint}><span>{w.text}</span>{typeof low === 'number' && typeof high === 'number' && <em>{money(low, r.currency)}–{(high / 100).toFixed(2)}</em>}</span>
      {doing && w.mid !== normalBid(r) && <Button size="xs" data-cell-action="" heldReason={r.writeBlock ?? doing.mayIdea} aria-label={`Use ${w.text} for ${r.text}`} onClick={() => doing.idea(r)}>Use</Button>}</span>
  )
}
