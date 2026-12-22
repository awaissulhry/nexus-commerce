'use client'

/**
 * Outbound › FBA › Today — the landing view of the FBA home (FBA v3 FW-20; boards F30 FbaToday, F31 FbaTodayStates,
 * F42 FbaTodayPhone; Owner pick FA 1). Only what needs a person first, then what ran by itself:
 *
 *   states       emergency stop on · Watch only · not the Owner (F31) · refresh failed · a decide answered 409
 *   Needs you    one card per stopped send: the exception, the limit meter, the checks, its fixes (POST …/decide, keyed);
 *                the card's name opens its exception window (`?exception=<id>`, FW-22). All calm: "Nothing needs you".
 *                Then one card per send that waits for a person (price, labels, shipped, stopped, draft), whoever
 *                started it (easy send slice 7): its button opens the send's window, where the act is.
 *                Then the SKUs low at Amazon, also with automatic sending Off (easy send C1); `LowStockSend` is the
 *                place of their send button. A check that failed says so, never "Nothing needs you".
 *   last night   four tiles (booked · spent since the run · void windows · watched only), the booked sends with Void now
 *                (F37 rows: €, who booked, a Countdown to Amazon's deadline; Void asks once in the home's dialog)
 *   cover        the FBA lane of the one supply ladder, per market (SupplyLadderBar)
 *   capacity     m³ per storage type against the limits typed from Seller Central (StageBar meter)
 *   next run     when, on low stock, the level, parcels, pallets
 *
 * The read is the home's (`useAreaLive`, one GET /api/fba/inbound/automation/today, live on the FBA events and
 * supply.status_changed). What the server lists in `comingLater` is drawn held with its reason (RULING L6). A BOOK fix
 * asks once in `BookDialog` (the € from GET …/plans/:id/book), then decides with `expectCents`. No control here changes
 * an Amazon FBA quantity.
 */
import type { ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, Info, Play, Printer, RotateCcw } from 'lucide-react'

import { Banner, Card, Countdown, EmptyState, KeyValue, MetricStrip } from '@/design-system/components'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Button, Pill, Skeleton, Tag } from '@/design-system/primitives'
import { SupplyLadderBar } from '@/design-system/viz/supply'
import Link from '@/lib/workspaces/Link'

import { ConflictBanner, RefreshFailedBanner } from '../../../_ui/AreaStates'
import { ReadError } from '../../../_ui/ReadError'
import { FBA_HOME } from '../../_lib/fbaLegacyRedirect'
import { ExceptionCard } from './exceptions/ExceptionCard'
import { ALL_EXCEPTIONS_HREF } from './exceptions/exceptionsModel'
import { useExceptionDecide } from './exceptions/useExceptionDecide'
import { LowStockSend } from './today/LowStockSend'
import { SendCard } from './today/SendCard'
import { MONEY_NOTE, voidHeld, voidRowView, type VoidTarget } from './today/stopVoidModel'
import {
  capacityViews, cardView, coverViews, lastNightView, laterWords, lowLines,
  lowPress, needsCount, needsYouWords, nextRunItems, noRunWords, phoneLine, planHref, sendView, todayStates, type TodayAnswer,
} from './today/todayModel'
import s from './today/today.module.css'

export interface TodayLive {
  updatedAt: number | null
  loading: boolean
  refreshFailed: boolean
  readFailed: boolean
  error: string | null
  refresh: () => void
}

export interface TodayViewProps {
  today: TodayAnswer | null
  live: TodayLive
  phone: boolean
  /** Why this person may change nothing here (no "Manage FBA inbound"), else null. */
  heldReason: string | null
  timeZone: string
  /** The phone's live note (drawn under the phone line, F42). */
  liveNote?: ReactNode
  /** Start again after an emergency stop (the Owner's; null when it may not be pressed here). */
  onStartAgain?: (() => void) | null
  startAgainBusy?: boolean
  /** Void now on a booked send (the home's dialog: asks once, naming the €). */
  onVoid?: (target: VoidTarget) => void
}

const VOID_HREF = `${FBA_HOME}?view=shipments&lane=way`

export default function TodayView({ today, live, phone, heldReason, timeZone, liveNote, onStartAgain, startAgainBusy, onVoid }: TodayViewProps) {
  const { refresh } = live
  // A fix: the same call as All exceptions and the exception window (FW-22, `useExceptionDecide`).
  const decide = useExceptionDecide({
    heldReason, timeZone, onSettled: refresh,
    month: today?.lastNight ? { usedCents: today.lastNight.monthUsedCents, limitCents: today.lastNight.monthLimitCents } : null,
  })
  const { conflict } = decide

  // ── the read's states ──
  if (!today) {
    if (live.readFailed) return <ReadError thing="FBA today" error={live.error ?? 'The server did not answer.'} shown={false} onRetry={refresh} reading={live.loading} />
    return <TodaySkeleton phone={phone} />
  }

  const now = Date.now()
  const states = todayStates(today, now, timeZone)
  const ctx = { heldReason, viewer: today.viewer }
  const cards = today.needsYou.cards.map((c) => ({ card: c, view: cardView(c, ctx, today.needsYou.comingLater) }))
  const low = lowLines(today, now, timeZone)
  const count = needsCount(today)
  const night = lastNightView(today)
  const covers = coverViews(today)
  const capacity = capacityViews(today)
  const voidWindows = today.voidWindows ?? []
  // The stop banner's Void now: the booking whose window ends first (the rows below hold the others).
  const soonest = voidWindows[0] ?? null

  return (
    <div className={phone ? `${s.today} ${s.phone}` : s.today} data-fba-today>
      {phone && (
        <div className={s.phoneLine}>
          {phoneLine(today) && <span>{phoneLine(today)}</span>}
          {liveNote}
        </div>
      )}

      {/* ── states (F31): each says what happened and what Auto did NOT do ── */}
      <RefreshFailedBanner thing="FBA today" error={live.refreshFailed ? live.error ?? 'The server did not answer.' : null} at={live.updatedAt} onRetry={refresh} reading={live.loading} />
      <ConflictBanner sentence={conflict} onReload={() => { decide.clearConflict(); refresh() }} reading={live.loading} />
      {states.stop && (
        <Banner
          tone="danger"
          title={states.stop.title}
          action={(
            <span className={s.bannerActions}>
              <Button
                size="sm"
                variant="danger-outline"
                touch={phone}
                heldReason={!soonest ? 'No booking is void-free now' : !onVoid ? 'Void now is not available here' : voidHeld(soonest, now, heldReason)}
                onClick={() => { if (soonest) onVoid?.(soonest) }}
              >
                <RotateCcw size={13} aria-hidden /> Void now{voidWindows.length > 1 ? ' · soonest' : ''}
              </Button>
              {onStartAgain !== undefined && (
                <Button size="sm" touch={phone} heldReason={!onStartAgain ? 'Only the Owner can start again' : startAgainBusy ? 'Starting…' : heldReason} onClick={() => onStartAgain?.()}>
                  <Play size={13} aria-hidden /> Start again
                </Button>
              )}
            </span>
          )}
        >
          {states.stop.words}
        </Banner>
      )}
      {states.watch && (
        <Banner tone="info" title={states.watch.title} action={<Button size="sm" touch={phone} asChild><Link href={`${FBA_HOME}?view=rules`}>Rules</Link></Button>}>
          {states.watch.words}
        </Banner>
      )}
      {states.noPermission && <Banner tone="neutral" icon={<Info size={16} aria-hidden />} title={states.noPermission.title}>{states.noPermission.words}</Banner>}

      {/* ── Needs you ── */}
      <section className={s.section} aria-labelledby="fba-today-needs">
        <div className={s.head}>
          <h2 id="fba-today-needs" className={s.h2}>Needs you</h2>
          {count !== null && <Tag tone={count > 0 ? 'warning' : 'neutral'}>{count}</Tag>}
          {!phone && today.needsYou.count > 0 && <span className={s.muted}>{needsYouWords(today.needsYou.cards, today.needsYou.sends)}</span>}
          <span className={s.grow} />
          {!phone && <Link className={s.link} href={ALL_EXCEPTIONS_HREF}>All exceptions</Link>}
        </div>
        {states.calm ? (
          <Card padded>
            <EmptyState
              icon={<CheckCircle2 size={22} aria-hidden />}
              title={states.calm.title}
              description={states.calm.words}
              action={<Button size="sm" touch={phone} asChild><Link href={`${FBA_HOME}?view=runs`}>Run log</Link></Button>}
            />
          </Card>
        ) : (
          <div className={s.cards}>
            {cards.map(({ card, view }) => (
              <ExceptionCard
                key={card.proposalId}
                card={card}
                view={view}
                phone={phone}
                timeZone={timeZone}
                busy={decide.busy}
                error={decide.errors[card.proposalId] ?? null}
                done={decide.done[card.proposalId] ?? null}
                onFix={(fix) => decide.press(card, fix)}
              />
            ))}
            {today.needsYou.sends.map((send) => <SendCard key={send.planId} view={sendView(send, now)} phone={phone} />)}
            {low.map((line) => (
              <article key={line.id} className={s.card} data-tone={line.id === 'waits' ? 'neutral' : 'warning'} data-fba-low={line.id}>
                <p className={s.flag}><AlertTriangle size={15} aria-hidden /> <span>{line.words}</span></p>
                <div className={s.actions}>
                  {line.send && <LowStockSend low={line.send} press={lowPress(today, line.send)} phone={phone} heldReason={heldReason} />}
                  {line.link && <Button size="sm" touch={phone} asChild><Link href={line.link.href}>{line.link.label}</Link></Button>}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* ── Ran by itself last night ── */}
      <section className={s.section} aria-labelledby="fba-today-night">
        <div className={s.head}>
          <h2 id="fba-today-night" className={s.h2}>Ran by itself last night</h2>
          {night && !phone && <span className={s.muted}>{night.summary}</span>}
          <span className={s.grow} />
          {night && !phone && <Link className={s.link} href={night.link.href}>{night.link.label}</Link>}
        </div>
        {!night ? (
          <p className={s.muted}>{noRunWords(today)}</p>
        ) : (
          <>
            {!phone && (
              <MetricStrip
                linkAs={Link}
                metrics={night.tiles.map((t) => ({ label: t.label, value: t.value, hint: t.hint, ...(t.later ? { title: laterWords(t.later) } : {}) }))}
              />
            )}
            {night.skipped && (
              <Card padded className={s.skipped}>
                <div className={s.rowTop}>
                  <span className={s.strong}>{night.skipped.title}</span>
                  <Pill tone="warning">Skipped</Pill>
                </div>
                <p className={s.text}>{night.skipped.words}</p>
                <div className={s.actions}>
                  <Button size="sm" variant="link" touch={phone} asChild><Link href={night.link.href}>Run log</Link></Button>
                  <Button size="sm" touch={phone} heldReason="Run now runs one rule at a time: open the rule in Rules"><Play size={13} aria-hidden /> Run now</Button>
                </div>
              </Card>
            )}
            {night.voidRows.length > 0 && (
              <Card padded header="Booked sends with an open void window" description={MONEY_NOTE}>
                <div className={s.voidRows}>
                  {night.voidRows.map((w) => {
                    const row = voidRowView(w, now, timeZone)
                    return (
                      <div key={w.planId} className={s.voidRow} data-fba-void={w.planId}>
                        <div className={s.voidWhen}>
                          <span className={s.strong}>{row.title}</span>
                          <span className={s.muted}>{row.by}</span>
                        </div>
                        {row.amount && <span className={`${s.strong} ${s.num}`}>{row.amount}</span>}
                        <div className={s.voidWhen}>
                          {row.until
                            ? <span className={row.urgent ? `${s.danger} ${s.num}` : `${s.strong} ${s.num}`}><Countdown to={row.until} label={(left) => left} doneLabel="window ended" /></span>
                            : null}
                          <span className={s.muted}>{row.untilWords}</span>
                        </div>
                        <div className={s.actions}>
                          <Button size="sm" variant="danger-outline" touch={phone} heldReason={!onVoid ? 'Void now is not available here' : voidHeld(w, now, heldReason)} onClick={() => onVoid?.(w)}>
                            <RotateCcw size={13} aria-hidden /> Void now
                          </Button>
                          <Button size="sm" touch={phone} asChild><Link href={planHref(w.planId)}>Open</Link></Button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </Card>
            )}
            {night.bookedLater && night.voidRows.length === 0 && (
              <Card padded className={s.bookedLater} data-coming-later>
                <div className={s.bookedText}>
                  <span className={s.strong}>Booked sends and their void windows</span>
                  <span className={s.muted}>{laterWords(night.bookedLater)}. Each booked send shows its €, its void deadline and Void now here; one print run for its labels.</span>
                </div>
                <div className={s.actions}>
                  <Button size="sm" touch={phone} asChild><Link href={VOID_HREF}>Open</Link></Button>
                  <Button size="sm" touch={phone} heldReason={laterWords(night.bookedLater)}><Printer size={13} aria-hidden /> Print all</Button>
                </div>
              </Card>
            )}
          </>
        )}
      </section>

      {/* ── cover · capacity · next run ── */}
      <div className={s.columns}>
        <section className={s.section} aria-labelledby="fba-today-cover">
          <div className={s.head}>
            <h2 id="fba-today-cover" className={s.h2}>FBA cover per market</h2>
            {!phone && <span className={s.muted}>Supply status of every SKU in a rule</span>}
            <span className={s.grow} />
            {!phone && <Link className={s.link} href={`${FBA_HOME}?view=skus`}>SKUs</Link>}
          </div>
          {today.coverByMarket.disabled ? (
            <p className={s.muted}>{today.coverByMarket.disabled}</p>
          ) : covers.length === 0 ? (
            <p className={s.muted}>No rule is on: switch a rule on in Rules to see its markets here.</p>
          ) : (
            <div className={s.stack}>
              {covers.map((c) => (
                <SupplyLadderBar
                  key={c.market}
                  counts={c.counts}
                  size="sm"
                  phone="scroll"
                  label={`${c.title} supply status`}
                  title={c.title}
                  noun="SKUs"
                  summary={(
                    <>
                      <b>{c.skus}</b> SKUs{c.median && <> · {c.median}</>}
                      {c.atRisk && <> · <span className={s.danger}>{c.atRisk}</span></>}
                      {c.notKnown && <> · {c.notKnown}</>}
                      {c.lands && <> · {c.lands}</>}
                      {c.waits && <> · {c.waits}</>}
                    </>
                  )}
                />
              ))}
            </div>
          )}
          {today.coverByMarket.warnings.map((w) => <p key={w} className={s.muted}>{w}</p>)}
        </section>

        <div className={s.stack}>
          <section className={s.section} aria-labelledby="fba-today-capacity">
            <div className={s.head}>
              <h2 id="fba-today-capacity" className={s.h2}>Capacity used{capacity[0] ? ` · ${capacity[0].month}` : ''}</h2>
              {!phone && <span className={s.muted}>m³ per storage type</span>}
              <span className={s.grow} />
              {!phone && <Link className={s.link} href={`${FBA_HOME}?view=rules&rule=limits`}>Edit limits</Link>}
            </div>
            {capacity.length === 0 ? <p className={s.muted}>No rule is on: no market to show.</p> : capacity.map((m) => (
              <div key={m.market} className={s.stack}>
                {capacity.length > 1 && <span className={s.strong}>{m.title}</span>}
                {m.rows.map((r) => (
                  <StageBar
                    key={r.type}
                    variant="meter"
                    size="sm"
                    label={`${m.title} ${r.label}`}
                    max={r.limit > 0 ? r.limit / 0.9 : 1}
                    markers={[{ at: r.limit, label: r.limitLabel }]}
                    segments={[
                      { id: 'at', label: 'at Amazon', value: r.atAmazon ?? 0, tone: 'cat-1' },
                      { id: 'booked', label: 'booked last night', value: r.booked ?? 0, tone: 'seq-2' },
                    ]}
                    wordsText={`${r.label} · ${r.words}`}
                    words={<span title={r.later ? laterWords(r.later) : undefined}><b>{r.label}</b> · {r.words}</span>}
                  />
                ))}
                {m.stale && <p className={s.warn}>{m.stale}</p>}
                <p className={s.muted}>{m.note}</p>
              </div>
            ))}
          </section>

          <section className={s.section} aria-labelledby="fba-today-next">
            <div className={s.head}>
              <h2 id="fba-today-next" className={s.h2}>Next run</h2>
              <span className={s.grow} />
              {!phone && <Link className={s.link} href={`${FBA_HOME}?view=rules`}>Rules and limits</Link>}
            </div>
            <KeyValue columns={phone ? 1 : 2} items={nextRunItems(today, now, timeZone).map((i) => ({ label: i.label, value: i.value }))} />
          </section>
        </div>
      </div>

      {decide.dialog}

      {!phone && (
        <p className={s.foot}><Info size={13} aria-hidden /> Today = exceptions first, then what Auto did, then cover, capacity and the next run. The 5 live views are unchanged behind the tabs.</p>
      )}
    </div>
  )
}

function TodaySkeleton({ phone }: { phone: boolean }) {
  return (
    <div className={phone ? `${s.today} ${s.phone}` : s.today} aria-busy="true" aria-label="Reading FBA today">
      <div className={s.head}><Skeleton width={160} height={16} /><Skeleton width={300} height={12} /></div>
      <div className={s.cards}>
        {[0, 1].map((i) => (
          <div key={i} className={s.card} data-tone="neutral">
            <Skeleton width="60%" height={14} />
            <Skeleton height={28} />
            <Skeleton height={28} />
          </div>
        ))}
      </div>
    </div>
  )
}
