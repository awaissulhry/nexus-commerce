'use client'

/**
 * Replenishment › By supplier — the "Send to FBA" card (board R08). One small card, no second calculator (rulings O2,
 * R-13/R-14): the numbers are Outbound › FBA's own (the ONE send function, GET …/replenishment/fba), the daily run's
 * proposals (GET /api/fba/inbound/automation) and Amazon's restock report ages (GET …/fba-restock/status). Deciding and
 * sending happen in Outbound › FBA; the card only links there. It never offers a control that changes an FBA quantity.
 *
 * States (R08): loading · automation off · nothing to send · read failed (never shown as zero) · normal.
 */
import { ArrowRight, RefreshCw } from 'lucide-react'
import { StageBar, type StageSegment } from '@/design-system/charts/stage-bar'
import { Banner } from '@/design-system/components'
import { Button, Pill, Skeleton } from '@/design-system/primitives'
import { usePolledList } from '@/lib/sync/use-polled-list'
import Link from '@/lib/workspaces/Link'
import { automationPill, readAutomationHome } from '../../outbound/fba/fbaHome'
import { readFailedWords } from '../_suggestions/suggestionsModel'
import { FBA_BANDS, FBA_BAND_TONE, FBA_BAND_WORDS, FBA_LINKS, fbaBands, restockAges } from './fbaCardModel'
import s from './supplier.module.css'

const FIVE_MIN = 300_000

export function FbaSendCard({ enabled }: { enabled: boolean }) {
  const skus = usePolledList<unknown>({ url: enabled ? '/api/fulfillment/replenishment/fba' : null, intervalMs: FIVE_MIN })
  const auto = usePolledList<unknown>({ url: enabled ? '/api/fba/inbound/automation' : null, intervalMs: FIVE_MIN })
  const restock = usePolledList<unknown>({ url: enabled ? '/api/fulfillment/replenishment/fba-restock/status' : null, intervalMs: FIVE_MIN })

  const bands = skus.data ? fbaBands(skus.data) : null
  const automation = auto.data ? readAutomationHome(200, auto.data) : null
  const pill = automationPill(automation, { timeZone: 'Europe/Rome', failed: !!auto.error })
  const ages = restock.data ? restockAges(restock.data) : null
  const open = <Button size="sm" asChild><Link href={FBA_LINKS.outbound}><ArrowRight size={13} aria-hidden /> Open Outbound › FBA</Link></Button>
  const panEu = <Button size="sm" variant="link" asChild><Link href={FBA_LINKS.panEu}>Pan-EU → Stock › Amazon FBA</Link></Button>

  const head = (
    <div className={s.cardHead}>
      <h2 className={s.cardTitle}>Send to FBA</h2>
      <Pill tone="neutral">Read only here</Pill>
    </div>
  )

  if (skus.error && !bands) {
    const refused = /HTTP 403/.test(skus.error)
    return (
      <section className={s.card} aria-label="Send to FBA">
        {head}
        {refused ? (
          <span className={s.cardSub}>Your role can see FBA numbers but not decide proposals. The link still opens Outbound › FBA read-only.</span>
        ) : (
          <Banner tone="danger" title="Could not read the FBA numbers" action={<Button size="sm" onClick={skus.refetch} heldReason={skus.loading ? 'Reading…' : null}><RefreshCw size={13} aria-hidden /> Try again</Button>}>
            {readFailedWords(skus.error)} Nothing is shown as zero.
          </Banner>
        )}
        <div className={s.cardLinks}>{open}</div>
      </section>
    )
  }

  if (!bands) {
    return (
      <section className={s.card} aria-label="Send to FBA" aria-busy>
        <h2 className={s.cardTitle}>Send to FBA</h2>
        <Skeleton height={8} />
        <Skeleton height={8} width="60%" />
      </section>
    )
  }

  if (automation?.level === 'OFF' && !automation.kill) {
    return (
      <section className={s.card} aria-label="Send to FBA">
        <h2 className={s.cardTitle}>Send to FBA</h2>
        <span className={s.cardSub}>FBA automation is Off for this business. Nothing is proposed; Outbound › FBA still shows every SKU&apos;s number.</span>
        <div className={s.cardLinks}>{open}</div>
      </section>
    )
  }

  if (bands.toSend === 0) {
    return (
      <section className={s.card} aria-label="Send to FBA">
        <h2 className={s.cardTitle}>Send to FBA</h2>
        <span className={s.cardSub}>Nothing to send: every FBA SKU is above its reorder point ({bands.skus} SKUs checked).</span>
        <div className={s.cardLinks}><Button size="sm" variant="link" asChild><Link href={FBA_LINKS.outbound}>Open Outbound › FBA</Link></Button></div>
      </section>
    )
  }

  const segments: StageSegment[] = FBA_BANDS.map(b => ({ id: b, label: FBA_BAND_WORDS[b], value: bands.counts[b], tone: FBA_BAND_TONE[b] }))
  const runAt = automation?.runAt ?? '06:30'
  const proposals = automation ? automation.pendingProposals : null
  return (
    <section className={s.card} aria-label="Send to FBA">
      {head}
      <StageBar
        label="FBA SKUs by cover at Amazon"
        variant="share"
        noun="SKUs"
        size="sm"
        title="FBA SKUs by cover at Amazon"
        summary={<><b>{bands.skus} SKUs</b> · <span className={s.late}>{bands.toSend} to send</span></>}
        segments={segments}
        status="ready"
      />
      <span className={s.cardSub}>
        {proposals != null && <>Today&apos;s run ({runAt}): <b>{proposals} {proposals === 1 ? 'proposal' : 'proposals'}</b> {proposals === 1 ? 'waits' : 'wait'} for you. </>}
        {pill.words}.
        {ages && ages.length > 0 && <> Amazon restock report {ages.map((a, i) => <span key={a.market}>{i ? ' · ' : ''}{a.words}{a.old && <> <Pill tone="warning">old</Pill></>}</span>)}</>}
      </span>
      <div className={s.cardLinks}>{open}{panEu}</div>
    </section>
  )
}
