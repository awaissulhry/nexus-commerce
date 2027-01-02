'use client'

import type { ReactElement } from 'react'
import { Clock } from 'lucide-react' // owr-a-f8a (row 28): the flags' clock (P rec.js:446)
import { Skeleton, Tag } from '@nexus/ui/primitives'
import { useProductionWords } from '../../../../../../lib/production/words'
import { HealthPill } from '../../../../../../lib/production/view/HealthPill'
import { healthStateOf } from '../../../../../../lib/production/health/model'
import type { BrandHealth } from '@nexus/factory-domain/production-brand/health'
import { DeptStrip } from '../../../../../../lib/department/view/DeptStrip'
import { basketPicturesOf } from '../basket-pictures' // owr-s2-tiles (P rec.js:438 deptStrip `basketPic(b, 30)`): the tiles' basket pictures, as Overview
import { Avatar } from '../../../../../../lib/record-thread/parts/Avatar'
import type { Order } from '../../../api'
import { dayInstant } from '../../../model'
import { NAMESPACE as DEPTH } from '../../../depth/model'
import type { OrderRecordActions, OrderRecordModel } from '../../record-model' // FR-10 (R2 #10): + the actions (the baskets' Try again)
import { AFTER, healthInputOf, orderWaitingOf, readOf, say } from '../../overview/model'
import { whereStripsOf } from '../../overview/where' // owr-a-f8a (W6): Problems & holds' own count, for "Nothing stops this order."
import { gatesOf } from '../../links/model'
import { healthWhyOf, nowStateOf, rushFlagsOf, urgencyOf, type HealthWhy } from '../../production/now'
import { basketsFailedOf, basketsLikely, flowWhyOf, nowSentenceOf, onItOf as onItNamesOf, passedOf, problemBasketsOf, readyOfBaskets, waitingFinalOf, waitingReleaseOf, type FlowWhy } from '../../production/flow-now' // FR-10: + basketsFailedOf
import { PartFailed } from '../../../../../../lib/record-sections/Kit' // FR-10 (R2 #10): a failed baskets read says so
import { Place } from '../../../../../../lib/stand-still/Place'
import { TilesCome } from './baskets-come'
import { useFlowWords } from '../../flow-words'
import { useLocale, useT } from '../../../../../../lib/i18n/provider' // owr-s2-bgf3: the latest update's time
import { formatDate, formatDateTime, formatDayTime } from '../../../../../../lib/i18n/format' // owr-a-f8b (W6): "since 28/11", as Dates & plan
import { asksOf } from '../../production/asks' // owr-s2-bgf3: the asks read the page holds (no new read)
import { printedOnceOf } from '../../print/model' // owr-gh-s2-flow-words (T6): the ONE "it was printed" fact

/**
 * The production read's why in the page's words (production/now healthWhyOf: the late pieces, a line planned after the promise or with no
 * date, a gate past its day, a person's mark, on track by the plan, the plan beside the promise) — the ONE sentence builder of both faces
 * of Production now (the older face's health block; owr-a-f8a: the design face's quiet why).
 */
export function useHealthWhyWords(): (entry: HealthWhy) => string {
  const t = useT('orders')
  const w = useProductionWords()
  const d = useT(DEPTH)
  const locale = useLocale()
  const day = (value: string) => formatDate(dayInstant(value), { locale })
  return (entry) => {
    switch (entry.kind) {
      case 'late':
        return t('productionTab.now.why.late', { promise: day(entry.promise), count: entry.open })
      case 'lineLate':
        return t('productionTab.now.why.lineLate', { line: entry.line, finish: day(entry.finish), count: entry.days, promise: day(entry.promise) })
      case 'lineNoDate':
        return t('productionTab.now.why.lineNoDate', { line: entry.line, promise: day(entry.promise) })
      case 'gateLate':
        return t('productionTab.now.why.gateLate', { gate: entry.gate.label ?? d(`gate.${entry.gate.kind ?? 'OTHER'}`), target: day(entry.target), promise: day(entry.promise) })
      case 'marked': {
        const state = healthStateOf((entry.computed as BrandHealth | null) ?? null)
        const params = { day: entry.at ? formatDate(entry.at, { locale }) : '—', reason: say(entry.reason, locale), health: state ? w.t(`parts.health.${state}`) : w.t('parts.health.none') }
        return entry.by ? t('productionTab.now.why.marked', { name: entry.by, ...params }) : t('productionTab.now.why.markedNoName', params)
      }
      case 'noDate':
        return t('productionTab.now.why.noDate')
      case 'onTrack':
        return entry.days === 0 ? t('productionTab.now.why.onTrackOnDay', { finish: day(entry.finish) }) : t('productionTab.now.why.onTrack', { finish: day(entry.finish), count: entry.days, promise: day(entry.promise) })
      case 'fromDates':
        return entry.plan ? w.t('parts.health.fromDates', { plan: day(entry.plan), promise: day(entry.promise) }) : w.t('parts.health.fromDatesNoPlan', { promise: day(entry.promise) })
    }
  }
}

/**
 * owr-s2-4 step 4 (O11; prototype rec.js productionTab "Production now") — the design's body of Production now, on the real page: ONE
 * sentence ("Stitching → Quality next." · "No basket yet. Print and start the work: …" · "Every piece is ready." · before the yes "Not
 * followed yet: …") with the stored health word beside it, the departments as tiles (S5's baskets per department), "Passed:" (the
 * order's own pieces per step — the production read's counts, never guessed — and "Ready k of n" baskets) and "On it:" (the workers S5's
 * office read names). Draws its model; fetches nothing.
 * FR-10 (fix round 2026-12-21, R2 #10): the baskets' first read failed (after its one quiet 429 retry) — "Couldn't load Baskets" with
 * its own Try again (actions.flow.onBaskets) where the sentence stood; never a silent nothing ("No basket yet" lost).
 * Two questions answer it, in any order. What came stands there at once; what is still read for the first time has its place: `reading` (the production
 * read: the health word and its why), `comes` (the board: the sentence, the tiles, the line under them).
 */
export function FlowNow({ order, model, actions, reading = false, comes = false }: { readonly order: Order; readonly model: OrderRecordModel; readonly actions?: OrderRecordActions; readonly reading?: boolean; readonly comes?: boolean }): ReactElement | null {
  const f = useFlowWords()
  const t = useT('orders') // owr-a-f8a (row 28): the flags' words, the older face's own
  const locale = useLocale()
  const readWhy = useHealthWhyWords() // owr-a-f8a (W6)
  if (!model.flow) return null
  const read = readOf(model.production)
  const headline = read?.headline ?? null
  const kept = nowStateOf(order, headline) === 'kept'
  // owr-a-f8a (W6; prototype rec.js:444 the flag says the word, a muted why beside it): the health word alone (never "Late · 2 d", no
  // popover) and ONE quiet sentence of why (production/flow-now flowWhyOf), On track saying Problems & holds' own count (the same strips
  // and gates: never "Nothing stops this order." beside a section that names one).
  // owr-a-f8b (rows 29, 30; P rec.js:412, :458): the floor's open problems — Problems & holds counts them among what stops the order.
  const problems = problemBasketsOf(model.flow.baskets).length
  const why: FlowWhy | null = kept
    ? flowWhyOf({
        health: headline?.health?.code ?? null,
        why: healthWhyOf({ order, headline, dates: read?.dates ?? null, lines: read?.lines ?? null }),
        promise: headline?.promise.date ?? order.promiseDate ?? null,
        stops: whereStripsOf(order, read, model.depth?.approval?.value ?? null, orderWaitingOf(order, model, locale)).strips.length + gatesOf(model.links).length + problems,
        problems,
        floorAsks: model.floorAsks?.asks.value?.length ?? 0,
        today: model.today,
        status: order.status,
      })
    : null
  const whyWords = (() => {
    switch (why?.kind) {
      case 'promised':
        return f('owr.now.why.late', { date: formatDate(dayInstant(why.promise), { locale }) })
      case 'stops':
        return why.count > 0 ? f('owr.holds.stops', { count: why.count }) : f('owr.holds.nothing')
      case 'problems':
        return f('owr.now.why.problems', { count: why.count }) // owr-a-f8b (P rec.js:412): "2 problems on the floor."
      case 'floorAsks':
        return f('owr.now.why.asks', { count: why.count })
      case 'soon':
        return f('owr.now.why.soon', { count: why.days })
      case 'read':
        return readWhy(why.why)
      default:
        return null
    }
  })()
  // owr-a-f8a (row 28; prototype rec.js:446): "Urgent (customer)" and "Rush (factory)" under the sentence, red with their clock — on a
  // started order (P: `started`; before the yes the order waits), from the production read's urgency and the order's priority level (the
  // Rush toggle's lever: the depth's read, as Set priority… reads it, else the production read's own).
  const flags = rushFlagsOf(urgencyOf(headline, read?.work ?? null), model.depth?.depth.value?.priority.level ?? headline?.urgency.officePriority.level)
  const started = order.status !== 'PENDING_APPROVAL'
  const baskets = model.flow.baskets
  const basketsFailed = basketsFailedOf(model.flow) // FR-10 (R2 #10)
  const sentence = nowSentenceOf({ status: order.status, baskets, locale, printed: printedOnceOf(order.chain) /* owr-gh-s2-flow-words (T6) */ })
  const ready = readyOfBaskets(baskets)
  const waitsRelease = waitingReleaseOf(baskets)
  const waitsFinal = waitingFinalOf(baskets)
  const hasBaskets = !!baskets && baskets.length > 0
  const passed = passedOf(model.flow.departments, baskets)
  const onIt = onItNamesOf(baskets)
  const latest = model.asks?.value ? asksOf(model.asks.value.issues).latest : null
  // owr-a-f8b (W6 part 2; prototype rec.js:440 stageLine): "<b>Stitching</b> → Quality next · since 28/11." — the lead basket's next DEPARTMENT
  // (S5's card `next`; none follows: "ready to ship"), the newest move of the order's baskets (none: no "since"); only the department bold,
  // as P ("Every piece is ready." bold whole; "Not followed yet…" and "No basket yet…" plain). An older answer without `next`: "Stitching now."
  const said = (() => {
    switch (sentence.kind) {
      case 'before':
        return f('owr.now.before')
      case 'noBasket':
        return f('owr.now.noBasket')
      case 'atCutting':
        return f('owr.now.atCutting') // owr-gh-s2-flow-words (T6)
      case 'allReady':
        return <b>{f('owr.now.allReady')}</b>
      case 'waitsRelease':
        return <b>{f(waitsFinal > 0 ? 'owr.now.waitsFinal' : 'owr.now.waitsRelease')}</b>
      case 'lead': {
        const since = sentence.since ? ` · ${f('owr.dates.since', { date: formatDayTime(sentence.since, { locale }).slice(0, 5) })}` : ''
        const mark = '\u0000'
        const words = sentence.next === null ? f('owr.now.leadOnly', { now: mark }) : sentence.next.kind === 'ready' ? f('owr.now.leadReady', { now: mark, since }) : f('owr.now.lead', { now: mark, next: sentence.next.short, since })
        const [before, after = ''] = words.split(mark)
        return (
          <>
            {before}
            <b>{sentence.dept}</b>
            {after}
          </>
        )
      }
      default:
        return null
    }
  })()
  // An order that is followed gets its health word; one before the yes or that left gets none.
  const healthComes = reading && started && !AFTER.includes(order.status)
  const tilesCome = comes && basketsLikely(order.lines) > 0
  return (
    <div className="fw-pt-flownow" aria-busy={reading || comes || undefined}>
      <p className="fw-pt-flownow-say">
        {said ? <span>{said}</span> : tilesCome ? <Skeleton width={215} height={20} /> : comes ? <Place>{f('owr.now.noBasket')}</Place> : null} {kept ? <HealthPill face="office" {...healthInputOf(order, headline, read?.dates ?? null)} daysLate={null} explain={false} /> : null}
        {whyWords ? <span className="fw-pt-sub">{whyWords}</span> : null}
        {healthComes ? (
          <>
            <HealthPill face="office" loading computed={undefined} />
            <Skeleton width={150} height={18} />
          </>
        ) : null}
      </p>
      {/* A piece that waits for its release says so, with the way to it (the Quality check page). */}
      {sentence.kind === 'waitsRelease' || waitsRelease > 0 || waitsFinal > 0 ? (
        <p className="fw-pt-hint">
          {waitsFinal > 0 ? `${f('owr.now.finals', { count: waitsFinal })} ` : null}
          {waitsRelease > 0 ? `${f('owr.now.releases', { count: waitsRelease })} ` : null}
          <a className="fw-pt-link" href={`${model.prefix}/quality/check`}>
            {f('owr.now.openCheck')}
          </a>
        </p>
      ) : null}
      {basketsFailed ? <PartFailed part={f('owr.baskets.title')} problem={basketsFailed} onRetry={() => actions?.flow?.onBaskets?.()} /> : null}
      {/* owr-s2-16 (look round 2 S2-14; prototype rec.js:443 `n ? deptStrip : ''`, `passed`): the route's departments as tiles and
          "Passed:" per department + "Ready k of n" — only once the order has baskets (no basket: the sentence says it). owr-s2-tiles: only the
          order's own routes' departments (use-order-flow routeTilesOf), each with its baskets' pictures (P `basketPic(b, 30)`). */}
      {hasBaskets && model.flow.departments && model.flow.departments.length > 0 ? <DeptStrip tiles={model.flow.departments.map((tile) => ({ ...tile, pictures: basketPicturesOf(baskets, tile.dept.no) }))} kind="baskets" /> : null}
      {tilesCome ? <TilesCome /> : null}
      {passed ? (
        <p className="fw-pt-passed">
          <b>{f('owr.now.passed')}</b>{' '}
          {passed.map((entry, index) => (
            <span key={entry.dept.id ?? entry.dept.no}>
              {index > 0 ? ' · ' : ''}
              {entry.dept.shortName} <b>{entry.count}</b>
            </span>
          ))}
          {ready ? (
            <span>
              {' · '}
              {f('owr.now.readyWord')} <b>{ready.ready}</b> {f('owr.now.of', { n: ready.of })}
            </span>
          ) : null}
        </p>
      ) : null}
      {started && (flags.customer || flags.rush) ? (
        <span className="fw-pt-inline" aria-label={t('productionTab.now.urgencyLabel')}>
          {flags.customer ? (
            <Tag tone="danger">
              <Clock size={12} aria-hidden /> {t('productionTab.now.urgentCustomer')}
            </Tag>
          ) : null}
          {flags.rush ? (
            <Tag tone="danger">
              <Clock size={12} aria-hidden /> {t('productionTab.now.rush')}
            </Tag>
          ) : null}
        </span>
      ) : null}
      {onIt.length > 0 ? (
        <p className="fw-pt-onit">
          <span className="fw-pt-label">{f('owr.now.onIt')}</span>
          {onIt.map((name) => (
            <span key={name} className="fw-pt-onit-who">
              <Avatar name={name} size="sm" /> {name}
            </span>
          ))}
        </p>
      ) : null}
      {/* owr-s2-bgf3 (prototype rec.js:444 `lastUp`: "Latest update from the floor · name · time · words", small and quiet, under the
          rest): the newest answered ask's reply, from the asks read the page already holds (production/asks asksOf) — no new read. The
          older face draws it in its own People block. */}
      {latest ? (
        <p className="fw-pt-hint fw-pt-flownow-latest">
          {[latest.by ? f('owr.now.latest', { by: latest.by, at: formatDateTime(latest.at, { locale }) }) : f('owr.now.latestNoName', { at: formatDateTime(latest.at, { locale }) }), latest.text].filter(Boolean).join(' · ')}
        </p>
      ) : null}
    </div>
  )
}
