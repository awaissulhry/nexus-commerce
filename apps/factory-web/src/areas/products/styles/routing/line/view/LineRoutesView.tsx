'use client'

import { StoreImage } from '../../../../../../lib/store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import { Image as ImageIcon, Route, SlidersHorizontal, Undo2 } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, FilterChip, Tag } from '@nexus/ui/primitives'
import { formatDate } from '../../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import { PartFailed, PartReading, Quiet, Section } from '../../../../../../lib/record-sections/Kit'
import type { Words } from '../../route/model'
import type { LineRow } from '../model'
import '../line.css'

/**
 * owb-pd6 step 6.4 (S4; design plan § 5v "Order › Production has a new section 'Route of each line'", § 5z; prototype prod.js
 * lineRoutesSec) — the section on the office order's Production tab (the base's slot, mounted after Team): each line with its steps as
 * the department bar, where its route comes from, and what the person may do — sales picks a model route; the production manager makes
 * "Another route for this order…" (the route builder, a reason needed) or goes "Back to the normal route". Once the basket cards are
 * printed every route is read only ("Fixed at the print of the basket cards"). Drawn with the section kit (lib/record-sections).
 * Draws its model; fetches nothing (_shared/parts/RouteOfEachLinePart.tsx). Office only: the customer never reaches it.
 */

export interface LineRoutesViewModel {
  readonly state: 'reading' | 'failed' | 'ready'
  /** A failed read: an `orders` problem key (the section kit's words). */
  readonly problem: string | null
  readonly answer: Words | null
  readonly rows: readonly LineRow[]
  /** The line a write runs on (its controls wait). */
  readonly busyLine: string | null
  /** Why "Another route for this order…" waits (the departments not read yet). */
  readonly exceptionHeld: Words | null
  readonly actProblem: Words | null
}

export interface LineRoutesViewActions {
  readonly onPick: (lineId: string, routeId: string | null) => void
  readonly onException: (lineId: string) => void
  readonly onBack: (lineId: string) => void
  readonly onRetry: () => void
}

export function LineRoutesView({ model, actions }: { model: LineRoutesViewModel; actions: LineRoutesViewActions }) {
  const t = useT('products-route')
  const locale = useLocale()
  const say = (words: Words) => t(words.key, words.params)
  return (
    // owb-pd-lm10 (LOOK MATCH, prototype prod.js lineRoutesSec): the marks (orange route tile, the count of lines); each line ONE tinted row —
    // the line in bold (· its model), its steps as words "A → B → …" (· why), then where the route comes from, the model chips, the doors.
    <Section
      id="route-of-each-line"
      title={t('line.section')}
      icon={<Route size={16} aria-hidden />}
      tone="orange"
      count={model.state === 'ready' ? model.rows.length || null : null}
      answer={model.state === 'ready' && model.answer ? say(model.answer) : undefined}
      info={<p>{t('line.info')}</p>}
    >
      {model.state === 'reading' && <PartReading rows={2} height={28} />}
      {model.state === 'failed' && <PartFailed part={t('line.section')} problem={model.problem ?? 'problem.read.internal'} onRetry={actions.onRetry} />}
      {model.state === 'ready' && model.rows.length === 0 && <Quiet>{t('line.none')}</Quiet>}
      {model.state === 'ready' && model.rows.length > 0 && (
        <ul className="fw-lr-list">
          {model.rows.map((row) => {
            const busy = model.busyLine === row.lineId
            const title = say(row.title)
            return (
              <li key={row.lineId} className="fw-lr-row">
                {/* owb-pd-lm12 (prototype itemPic(it, 28)): the line's picture, or a quiet tile. */}
                <span className="fw-lr-pic">{row.picture ? <StoreImage src={row.picture} alt="" loading="lazy" /> : <ImageIcon size={14} aria-hidden />}</span>
                <div className="fw-lr-main">
                  <span className="fw-lr-name">
                    <b>{title}</b>
                    {row.routeName && <span className="fw-lr-route"> · {row.routeName}</span>}
                  </span>
                  <small className="fw-lr-steps">
                    {row.route.map((dept) => dept.shortName).join(' → ')}
                    {row.exception && (
                      <>
                        {' · '}
                        {t('line.why', { reason: row.exception.reason })}{' '}
                        <span className="fw-lr-when">{row.exception.by ? t('line.whenBy', { by: row.exception.by, date: formatDate(row.exception.at, { locale }) }) : t('line.when', { date: formatDate(row.exception.at, { locale }) })}</span>
                      </>
                    )}
                  </small>
                  {/* owr-s5-f2 (FLOOR finish audit row 6; P fsteps.js:197 `.rx-n`): the floor's change itself, a small line under the route */}
                  {row.floorChange ? (
                    <small className="fw-lr-floor">
                      <Route size={12} aria-hidden />{' '}
                      {t('line.floorChange', {
                        baskets: row.floorChange.baskets.map((basket) => `${basket.name} ${basket.steps}`).join(' · '),
                        why: t(`line.floorWhy.${row.floorChange.why}`),
                      })}
                      {row.floorChange.by ? <> · <bdi>{row.floorChange.by}</bdi></> : null}
                    </small>
                  ) : null}
                </div>
                {/* owr-s4-28 RL-1 + RL-5 (prototype js/prod.js:284 `flag t-orange` "Changed on the floor", `flag t-${FROM[from][0]}`): the
                    design's flags — the DS Tag in the source's tone, a line round it (line.css `.fw-lr-flag`). */}
                {row.floorChanged && <Tag className="fw-lr-flag is-orange">{t('line.floorChanged')}</Tag>}
                <Tag className={`fw-lr-flag is-${row.source.tone}`}>{t(row.source.key)}</Tag>
                {(row.may.pick || row.may.exception || row.may.back) && (
                  <div className="fw-lr-acts">
                    {row.may.pick && (
                      <span className="fw-lr-pick" role="group" aria-label={t('line.pickOf', { line: title })}>
                        <FilterChip size="md" pressed={row.pickValue === ''} disabled={busy} onClick={() => actions.onPick(row.lineId, null)}>
                          {t('line.normal')}
                        </FilterChip>
                        {row.choices.map((choice) => (
                          <FilterChip key={choice.routeId} size="md" pressed={row.pickValue === choice.routeId} disabled={busy} onClick={() => actions.onPick(row.lineId, choice.routeId)}>
                            {choice.name}
                          </FilterChip>
                        ))}
                      </span>
                    )}
                    {row.may.exception && (
                      <Button size="sm" heldReason={busy ? t('held.busy') : model.exceptionHeld ? say(model.exceptionHeld) : null} onClick={() => actions.onException(row.lineId)}>
                        <SlidersHorizontal size={13} aria-hidden /> {t('line.another')}
                      </Button>
                    )}
                    {row.may.back && (
                      <Button size="sm" variant="quiet" heldReason={busy ? t('held.busy') : null} onClick={() => actions.onBack(row.lineId)}>
                        <Undo2 size={13} aria-hidden /> {t('line.back')}
                      </Button>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {model.actProblem && <Banner tone="danger" title={say(model.actProblem)} />}
    </Section>
  )
}
