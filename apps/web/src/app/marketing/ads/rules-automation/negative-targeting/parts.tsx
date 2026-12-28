'use client'

/** Small pieces that more than one view of Negative targeting draws: the first cell of a row, its state, the row of sales that did not come. */
import { keywordWords } from '../_shared/aimWords'
import { CountMeter } from '@/design-system/charts/count-meter'
import { Tag } from '@/design-system/primitives'
import { ChannelMark } from '../../_frame'
import { ActCell, Go, HowTag } from '../_searches/parts'
import { expectOf, expectSaid, isPage, isOwn, kindOf, KIND_WORD, nameOf, roundSales, termOf, type StateSaid } from './waste/rows'
import type { Act } from './waste/useWasteTasks'
import type { Match, Ref, RowKind, WasteRow } from './waste/wasteTypes'
import './negatives.css'

export interface Named { kind: RowKind; text: string; match: Match }
/** What it is, with its name; under it the campaign it runs in. On a card the name is read to its end. */
export function NameCell({ r, campaign, more, card }: { r: Named; campaign: string; /** The campaign holds it whole. */ more?: string | null; card?: boolean }) {
  const own = isOwn(r)
  if (card) return <span className="ads-h-card"><ChannelMark channel="amazon" size={16} /><span>{nameOf(r)} {own && <HowTag role={r.match} />}</span></span>
  return <span className="ads-h-q"><ChannelMark channel="amazon" size={16} /><span className="t"><span className="n">{isPage(r) && <span className="pre">Page</span>}<b>{keywordWords(termOf(r))}</b>{own && <HowTag role={r.match} />}</span><em><span className="ads-n-kind">{KIND_WORD[kindOf(r)]}</span><i>{campaign}</i>{more && <span>{more}</span>}</em></span></span>
}
/** The state of a row: what was just done to it, or what it is, and how far one yes goes. */
export function StateCell({ s, act, under, sent = 'now' }: { s: StateSaid; act: Act | null; under?: { words: string; /** All of it, for the pointer. */ whole?: string; bad?: true } | null; sent?: string }) {
  if (act) return <ActCell act={act} sent={sent} />
  const tag = <span title={s.why ?? undefined}><Tag tone={s.tone}>{s.word}</Tag></span>
  return under ? <span className="ads-two-line ads-n-state"><span>{tag}</span><em data-bad={under.bad} title={under.whole}>{under.words}</em></span> : tag
}
/** What this money should have brought: a row of empty places, one for each sale that did not come. */
export function Expected({ w, size = 'sm' }: { w: Pick<WasteRow, 'd' | 'test'>; size?: 'sm' | 'md' }) {
  const e = expectOf(w)
  if (e.sales === null) return <span title="No target for the cost of a sale is set, so Nexus cannot say how many it should bring">{expectSaid(e)}</span>
  if (e.orders) return <span><b>{e.orders}</b> sold, {roundSales(e.sales)} expected</span>
  const m = roundSales(e.sales)
  // More places than fit beside a number are said, not drawn.
  if (m > 6) return <span><b>0</b> of {m}</span>
  return <CountMeter label="Sales against what this money should bring" value={0} max={m} size={size} words={<><b>0</b> of {m}</>} wordsText={`0 of ${m} sales`} />
}
/** Campaign, and under it the ad group; each opens in the campaign pages. */
export const Place = ({ campaign, adGroup, whole }: { campaign: Ref | null; adGroup: Ref | null; whole?: boolean }) => <span className="ads-two-line ads-h-long"><b><Go href={campaign?.href}>{campaign?.name ?? 'A campaign that is gone'}</Go></b><em>{adGroup && !whole ? <Go href={adGroup.href}>{adGroup.name}</Go> : 'whole campaign'}</em></span>
export { Drop, Later, TakeAway } from '../_searches/parts'
