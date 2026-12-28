'use client'

/** The columns of changes: in Suggestions what Nexus did by itself, in the Change log everything. */
import { Bot, CalendarClock, Clock, HandCoins, MessageSquareText, RotateCw, Sparkles, Store, Undo2, UserRound, Workflow, Zap, type LucideIcon } from 'lucide-react'
import type { AdsTodayChange, AdsTodayMaker } from '@nexus/shared/ads-today'
import type { ColDef } from '@/design-system/grid'
import { Button, Tag } from '@/design-system/primitives'
import { ChannelMark, marketName } from '../_frame'
import { whenCap } from '../campaigns/_manager/format'
import { backWords, beforeAfter, changeWords, errorOf, failed, HELP, helpWords, MAKER, makerName, thinOf, titleOf, underOf, WENT, whyOf } from './change'
import './today.css'

export const MAKER_ICON: Readonly<Record<AdsTodayMaker, LucideIcon>> = { you: UserRound, rule: Workflow, plan: Clock, brain: Bot, schedule: CalendarClock, budget: HandCoins, goal: Sparkles, claude: MessageSquareText, engine: Zap, shop: Store }
export function Who({ maker, by }: { maker: AdsTodayMaker; by: string }) {
  const I = MAKER_ICON[maker]
  return <span className="ads-t-kindcell"><span className="ads-t-who" data-you={maker === 'you' || maker === 'shop' || undefined}><I size={14} aria-hidden /></span><span className="ads-two-line"><b>{MAKER[maker]}</b><em title={by}>{by}</em></span></span>
}
export const WentTag = ({ c }: { c: AdsTodayChange }) => (c.went === 'note' ? <span className="ads-muted">A note</span> : <Tag tone={WENT[c.went].tone} title={errorOf(c) || WENT[c.went].says}>{WENT[c.went].word}</Tag>)

const cell = 'nds-ag-cell'
type Col = ColDef<AdsTodayChange>
type P = { data: AdsTodayChange }
const NAME: Col = { colId: 'name', headerName: 'What', flex: 1, minWidth: 244, valueGetter: (p) => (p.data ? titleOf(p.data) : ''), cellRenderer: (p: P) => <span className="ads-t-kindcell"><ChannelMark channel={p.data.channel} size={15} /><span className="ads-two-line"><b title={titleOf(p.data)}>{titleOf(p.data)}</b><em title={underOf(p.data)}>{underOf(p.data)}</em></span></span> }
const WHEN: Col = { colId: 'when', headerName: 'When', width: 134, cellClass: cell, valueGetter: (p) => p.data?.at, cellRenderer: (p: P) => whenCap(p.data.at) }
const CHANGE: Col = { colId: 'change', headerName: 'From → to', width: 178, cellClass: cell, valueGetter: (p) => (p.data ? changeWords(p.data) : ''), cellRenderer: (p: P) => { const w = changeWords(p.data), [a, b] = beforeAfter(p.data); return w === '–' ? <span className="ads-muted">–</span> : <span className="ads-t-ba" title={w}>{p.data.before !== null && <>{a} → </>}<b>{b}</b></span> } }
const WHY: Col = { colId: 'why', headerName: 'Why', width: 240, cellClass: cell, valueGetter: (p) => (p.data ? whyOf(p.data) : ''), cellRenderer: (p: P) => { const w = whyOf(p.data), thin = thinOf(p.data); return thin ? <span className="ads-two-line" title={`${w} ${thin}`}><span>{w || 'No reason written'}</span><em className="ads-t-risk">Rests on few numbers</em></span> : w ? <span className="ads-t-cut" title={w}>{w}</span> : <span className="ads-muted">{p.data.went === 'note' ? '' : 'No reason written'}</span> } }
const SHOP: Col = { colId: 'shop', headerName: 'At the shop', width: 132, cellClass: cell, valueGetter: (p) => (p.data ? WENT[p.data.went].word : ''), cellRenderer: (p: P) => <WentTag c={p.data} /> }
const WHO: Col = { colId: 'who', headerName: 'Who did it', width: 218, valueGetter: (p) => (p.data ? `${MAKER[p.data.maker]} ${makerName(p.data)}` : ''), cellRenderer: (p: P) => <Who maker={p.data.maker} by={makerName(p.data)} /> }
const HELPED: Col = { colId: 'help', headerName: 'Did it help?', width: 196, valueGetter: (p) => (p.data?.help ? HELP[p.data.help.v].word : ''), cellRenderer: (p: P) => { const h = p.data.help; return h ? <span className="ads-t-kindcell"><Tag tone={HELP[h.v].tone}>{HELP[h.v].word}</Tag><span className="ads-small ads-sub">{helpWords(h)}</span></span> : <span className="ads-muted">{/^(bid|budget|place)/.test(p.data.what) && p.data.channel === 'amazon' ? 'Known after a week' : 'Not judged'}</span> } }
const back = (open: (c: AdsTodayChange) => void): Col => ({ colId: 'back', headerName: '', width: 144, sortable: false, cellClass: cell, cellRenderer: (p: P) => {
  const c = p.data, late = c.back.can === 'back' && c.back.until ? Date.parse(c.back.until) < Date.now() : false
  if (c.back.can === 'stop') return <Button size="xs" onClick={() => open(c)}>Stop it</Button>
  if (c.back.can === 'keep') return <Button size="xs" onClick={() => open(c)}>Keep or not…</Button>
  if (failed(c)) return <Button size="xs" onClick={() => open(c)}><RotateCw size={12} aria-hidden /> Look</Button>
  if (c.back.can === 'back' && !late) return <Button size="xs" onClick={() => open(c)}><Undo2 size={12} aria-hidden /> Take back…</Button>
  return <span className="ads-muted ads-small">{late ? 'Too late' : backWords(c)}</span>
} })

export const aloneCols = (open: (c: AdsTodayChange) => void): Col[] => [NAME, WHEN, CHANGE, { ...WHY, cellRenderer: (p: P) => whyOf(p.data).length > 34 ? <span className="ads-t-cut" title={`${whyOf(p.data)} (${makerName(p.data)})`}>{whyOf(p.data)}</span> : <span className="ads-two-line"><span title={whyOf(p.data)}>{whyOf(p.data) || 'No reason written'}</span><em title={makerName(p.data)}>{makerName(p.data)}</em></span> }, HELPED, SHOP, back(open)]
export const logCols = (open: (c: AdsTodayChange) => void): Col[] => [NAME, WHEN, WHO, CHANGE, WHY,
  { colId: 'market', headerName: 'Market', width: 110, hide: true, cellClass: cell, valueGetter: (p) => (p.data?.market ? marketName(p.data.market) : '–') }, { colId: 'tries', headerName: 'Times sent', width: 112, hide: true, type: 'rightAligned', valueGetter: (p) => p.data?.tries ?? null, valueFormatter: (p) => (p.value == null ? '–' : String(p.value)) }, { colId: 'count', headerName: 'Changes in one', width: 130, hide: true, type: 'rightAligned', valueGetter: (p) => p.data?.count ?? 1 }, { ...HELPED, hide: true },
  SHOP, back(open)]
