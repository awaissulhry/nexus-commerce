'use client'

/** Searches and keywords where people clicked and nobody bought: the five most expensive, and one press that blocks them. It is the list of the page Negative targeting, with its own look-before-you-send window. */
import { useCallback, useEffect, useRef } from 'react'
import { Check, ShieldBan } from 'lucide-react'
import { ReviewChangesModal, StepUpModal } from '@/design-system/patterns'
import { Button, Skeleton } from '@/design-system/primitives'
import { AdsLink, marketName } from '../_frame'
import { Card } from '../_parts/Card'
import { euro, euro0, many } from '../_parts/money/format'
import { NotRead } from '../_parts/states'
import type { Read } from '../rules-automation/dayparting/_data/api'
import { emitAdsChange } from '../rules-automation/_shared/adsBus'
import { useWasteReview } from '../rules-automation/negative-targeting/waste/useWasteReview'
import { wasteBulkPlan } from '../rules-automation/negative-targeting/waste/wasteModel'
import type { RowsAnswer, WasteRow } from '../rules-automation/negative-targeting/waste/wasteTypes'
import { WASTE_PAGE } from './_model/needs'
import { shopsOf, type PartProps } from './parts'

/** What a press sends for these rows: a search is blocked in its ad group, a keyword of your own is paused. */
export function blockOf(rows: readonly WasteRow[]): { items: ReturnType<typeof wasteBulkPlan>['items']; left: ReturnType<typeof wasteBulkPlan>['left'] } {
  const terms = wasteBulkPlan(rows.filter((r) => r.kind === 'TERM'), 'negExact'), words = wasteBulkPlan(rows.filter((r) => r.kind !== 'TERM'), 'pause')
  // Words that came in through a product target are still words: they are blocked as words, not as a product.
  const text = new Map(rows.map((r) => [r.id, r.text])), items = terms.items.map((i) => (i.action === 'NEGATE_ASIN' && !/^b0[a-z0-9]{8}$/i.test((text.get(i.rowId) ?? '').trim()) ? { ...i, action: 'NEGATE_EXACT' as const, where: 'adGroup' as const } : i))
  return { items: [...items, ...words.items], left: [...terms.left, ...words.left] }
}
export function Waste({ where, waste, asked, held, win, put }: Pick<PartProps, 'where' | 'put'> & { waste: Read<RowsAnswer>; /** The list is of one market, or of all. */ asked: boolean; held: string | null; win: boolean }) {
  const s = shopsOf(where), again = useCallback(async () => { emitAdsChange('ads.keyword.changed'); await waste.again() }, [waste.again]), r = useWasteReview({ market: null, after: again }), d = waste.data, t = d?.totals, all = blockOf(d?.rows ?? []), one = (x: WasteRow) => blockOf([x]), page = `${WASTE_PAGE}?show=wasting`
  const ask = (rows: readonly WasteRow[]) => { const p = blockOf(rows); if (p.items.length) r.ask({ kind: 'change', items: p.items, left: p.left, texts: Object.fromEntries(rows.map((x) => [x.id, x.text])) }) }
  const spend = t ? (t.wastingSpendCents != null ? euro0(t.wastingSpendCents, t.currency) : Object.entries(t.wastingSpendByCurrency ?? {}).map(([c, v]) => euro0(v, c)).join(' · ')) : null, close = () => { r.close(); if (win) put({ win: null }) }, v = r.review
  return (
    <Card title="Clicks without a sale" sub={`Searches and keywords where people clicked and nobody bought.${d ? ` ${t?.wastingWindows?.at(-1) ?? d.criteria.windowDays} days, Amazon.` : ''}`}>
      {!s.amazon ? <p className="ads-check ok"><span>{s.ebay ? 'eBay does not tell the searches of a day, so they stand on the page of each campaign.' : 'Google and Meta do not tell Nexus the searches.'}</span></p>
        : !asked ? <p className="ads-sub">This list is for one market or for all. <AdsLink className="ads-link" href={page}>Open it, and pick the market there</AdsLink></p> : waste.error && !d ? <NotRead what="The searches" onRetry={() => void waste.again()}>This does not mean that no click is wasted.</NotRead> : !d ? <Skeleton width="100%" height={200} />
        : !t!.wasting ? <p className="ads-check ok"><Check size={15} aria-hidden /><span>No search costs money without a sale here.</span></p> : <>
          <div className="ads-o-bigline">{spend && <b>{spend}</b>}<span>on {many(t!.wasting, 'search or keyword', 'searches and keywords')}.{t!.waiting > 0 && ` ${many(t!.waiting, 'waits', 'wait')} for your yes.`}</span></div>
          <ul className="ads-o-short">{d.rows.slice(0, 5).map((x) => { const p = one(x); return <li key={x.id}><span className="nm"><b title={x.text}>{x.text}</b><em>{marketName(x.market)} · {x.campaign.name} · {many(x.d?.clicks ?? 0, 'click')}</em></span><span className="vl"><b>{euro(x.d?.spendCents, x.currency)}</b></span><Button size="xs" heldReason={held ?? (p.items.length ? null : p.left[0]?.why ?? 'It cannot be blocked from here')} onClick={() => ask([x])}>{x.kind === 'TERM' ? 'Block' : 'Pause'}</Button></li> })}</ul>
          <div className="ads-o-foot"><Button variant="tonal" size="sm" heldReason={held ?? (all.items.length ? null : 'None of these can be blocked from here')} onClick={() => ask(d.rows)}><ShieldBan size={13} aria-hidden /> Stop the {all.items.length} most expensive…</Button><AdsLink className="ads-link ads-small" href={page}>All {t!.wasting}</AdsLink></div></>}
      {win && !v && d && all.items.length > 0 && <Ask go={() => ask(d.rows)} />}
      {v && <ReviewChangesModal open onClose={close} title={v.state.phase === 'done' ? undefined : v.title} changes={v.changes} state={v.state} summary={v.summary} lead={v.lead} problems={v.problems} saveLabel={v.saveLabel} doneVerb={v.doneVerb} ackLabel={v.ackLabel} onSave={() => void r.save()} onRetry={r.retry} size={r.size}
        doneActions={v.state.phase === 'done' && (v.undo || v.noUndo) ? <Button heldReason={v.undo ? null : v.noUndo} aria-busy={v.undoing || undefined} onClick={() => { if (!v.undoing) void r.undoSaved() }}>{v.undoing ? 'One moment…' : v.undoLabel ?? 'Take back'}</Button> : undefined} />}
      {r.stepUp && v && <StepUpModal open title="Your code" sentence="This step needs the code of your authenticator." busy={r.stepUp.busy} error={r.stepUp.error} confirmLabel={v.saveLabel} onSubmit={(code) => void r.submitCode(code)} onClose={r.cancelCode} />}
    </Card>
  )
}
/** The plan of the day opens the same window through the address. */
function Ask({ go }: { go: () => void }) { const once = useRef(false); useEffect(() => { if (!once.current) { once.current = true; go() } }, [go]); return null }
