'use client'

import { Info, Lock, Pencil, Plus, Route, Tag as TagIcon, UserCheck, Users, X } from 'lucide-react'
import { Banner, KeyValue } from '@nexus/ui/components'
import { Button, FilterChip, Skeleton, Tag } from '@nexus/ui/primitives'
import { departmentIconOf } from '../../../../../lib/department/icons'
import { departmentToneClass, type Department } from '../../../../../lib/department/model'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { AnswerLine, Section } from '../../../../../lib/record-sections/Kit'
import type { StyleRouteView } from '../route/api'
import { minutesWords, type RouteChip, type RouteRow, type Words } from '../route/model'
import '../route/route.css'

/**
 * owb-pd6 step 6.1 (S4; design plan § 5u, § 5v; prototype prod.js prodOpsTab) — the face of the product tab "Route". owb-pd-lm4 (LOOK
 * MATCH): in the prototype's order and words — the blue answer line ("N steps in the product’s route. A → B → …"), the lock line of a
 * released revision, the section "Routes" (the bold answer: whose route it is and which floor departments it skips; "Which route" with
 * the chips "The product’s route" / a model / a customer; the steps: a flag with the department's icon and the step's number, the
 * department's name in bold with "new department", the minutes; "N minutes for one piece."; the three doors in the head; ⓘ), the
 * section "Who decides the route" (four columns: the product, a model or a customer, one order line, when), and the note of the new
 * departments. Draws its model; fetches nothing (route/RouteContainer.tsx reads). Words: `products-route`.
 * owr-s4-11 (look SP-9 / W70): the steps table spans the whole card — its body, scroll, lock line and chip classes were the record
 * thread's (`.fw-rt-body` 72ch, `.fw-rt-scroll` padding, `.fw-rt-lock` warning colour, `.fw-rt-chip`: lib/record-thread) and are this
 * tab's own now (`fw-rtv-*`); "Which route" is the design's 34 px pills (`.mfield .pchip`), its label and the department names in the
 * design's weight.
 */

export interface RouteViewModel {
  /** `outside`: no office around (the design index, a test's render); `reading`; `failed` (with `problem`); `ready`. */
  readonly state: 'outside' | 'reading' | 'failed' | 'ready'
  readonly problem: string | null
  readonly chips: readonly RouteChip[]
  readonly chosen: StyleRouteView | null
  readonly rows: readonly RouteRow[]
  readonly total: string | null
  readonly notes: { readonly errors: readonly string[]; readonly warnings: readonly string[] }
  /** owb-pd-lm4: the line on top (the product's route). */
  readonly line: { readonly lead: Words; readonly path: string; readonly others: Words | null }
  /** owb-pd-lm4: the routes section's answer (bold: whose route; then the rest). */
  readonly answer: { readonly strong: Words | null; readonly name: string | null; readonly rest: readonly Words[] }
  /** owb-pd-lm4: the chosen route's departments that are not on the floor's six. */
  readonly fresh: readonly Department[]
  /** owb-pd-lm4: a released revision's lock line; null: a draft. */
  readonly lock: { readonly revision: number } | null
  /** Why the three doors are held; null: they act. */
  readonly held: Words | null
  /** "Start revision n…" is offered on a released revision with no draft yet (the record's own window). */
  readonly start: { readonly next: number } | null
  readonly busy: boolean
  /** A take-out the server refused, in words. */
  readonly actProblem: string | null
}

export interface RouteViewActions {
  readonly onChoose: (routeId: string | null) => void
  readonly onEdit: () => void
  readonly onNew: () => void
  readonly onTakeOut: () => void
  readonly onRetry: () => void
  readonly onStartRevision?: () => void
}

/** The step's flag: the department's icon and the step's number, in the department's colour (never colour alone). */
function StepFlag({ row }: { row: RouteRow }) {
  const Icon = row.dept ? departmentIconOf(row.dept.icon) : null
  return (
    <span className={`fw-rt-flag ${row.dept ? departmentToneClass(row.dept.tone) : 'fw-dept-tone-slate'}`}>
      {Icon ? <Icon size={12} aria-hidden /> : <Route size={12} aria-hidden />}
      {row.no}
    </span>
  )
}

export function RouteView({ model, actions }: { model: RouteViewModel; actions: RouteViewActions }) {
  const t = useT('products-route')
  const locale = useLocale()
  const say = (words: Words) => t(words.key, words.params)
  const held = model.held ? say(model.held) : model.busy ? t('held.busy') : null
  const ready = model.state === 'ready'
  const doors = ready
    ? [
        <Button key="edit" size="sm" heldReason={held} onClick={actions.onEdit}>
          <Pencil size={13} aria-hidden /> {t('action.edit')}
        </Button>,
        <Button key="new" size="sm" heldReason={held} onClick={actions.onNew}>
          <Plus size={13} aria-hidden /> {t('action.new')}
        </Button>,
        ...(model.chosen
          ? [
              <Button key="out" size="sm" variant="quiet" heldReason={held} onClick={actions.onTakeOut} aria-label={t('action.takeOutOf', { name: model.chosen.name })}>
                <X size={13} aria-hidden /> {t('action.takeOut')}
              </Button>,
            ]
          : []),
      ]
    : []
  const answer = ready ? (
    <>
      {model.answer.strong ? <b>{say(model.answer.strong)}</b> : model.answer.name ? <b>{model.answer.name}</b> : null}
      {model.answer.name ? ' · ' : ' '}
      {model.answer.rest.map(say).join(' ')}
    </>
  ) : undefined
  const freshNames = model.fresh.map((dept) => dept.shortName)

  return (
    <div className="fw-rt-room">
      <div className="fw-rt">
        {/* owr-s4-11 (look SP-9; prototype answerLine 'route' blue): the kit's answer line — a bordered card, its white icon tile. */}
        {ready && (
          <AnswerLine icon={<Route />} tone="blue">
            <b>{say(model.line.lead)}</b>
            {model.line.path ? ` ${model.line.path}.` : ''}
            {model.line.others ? ` ${say(model.line.others)}` : ''}
          </AnswerLine>
        )}
        {model.lock && (
          <p className="fw-rtv-lock">
            <Lock size={13} aria-hidden /> {t('routes.lock', { revision: model.lock.revision })}
          </p>
        )}

        {/* owb-pd-lm10 (LOOK MATCH, prototype prodOpsTab sec()): the marks — orange route tile, the count of routes; the answer under the head. */}
        <Section id="routes" title={t('routes.title')} icon={<Route size={16} aria-hidden />} tone="orange" count={model.state === 'ready' ? model.chips.length || null : null} answer={answer} buttons={doors} info={t('routes.info')}>
          {model.state === 'outside' && <p className="fw-rt-quiet">{t('routes.outside')}</p>}
          {model.state === 'reading' && (
            <div className="fw-rt-skel" aria-busy="true">
              <Skeleton height={24} />
              <Skeleton height={24} />
              <Skeleton height={24} />
            </div>
          )}
          {model.state === 'failed' && (
            <Banner
              tone="danger"
              title={t('routes.failed')}
              action={
                <Button size="sm" onClick={actions.onRetry}>
                  {t('common.retry')}
                </Button>
              }
            >
              {t(model.problem ?? 'problem.unavailable')}
            </Banner>
          )}
          {ready && (
            <div className="fw-rtv-body">
              <div className="fw-rt-which">
                <span className="fw-rt-label" id="fw-rt-which">
                  {t('routes.which')}
                </span>
                <div className="fw-rt-chips" role="group" aria-labelledby="fw-rt-which">
                  {model.chips.map((chip) => (
                    <FilterChip key={chip.id ?? 'product'} pressed={chip.pressed} onClick={() => actions.onChoose(chip.id)}>
                      {chip.kind === 'PRODUCT' ? (
                        t('routes.product')
                      ) : (
                        <span className="fw-rtv-chip">
                          {chip.kind === 'CUSTOMER' ? <Users size={13} aria-hidden /> : <TagIcon size={13} aria-hidden />}
                          <span className="fw-rt-chip-name">{chip.name}</span>
                          {chip.party ? <span className="fw-rt-chip-party">· {chip.party.name}</span> : null}
                        </span>
                      )}
                    </FilterChip>
                  ))}
                </div>
              </div>

              {model.rows.length === 0 ? (
                <p className="fw-rt-quiet">{t('routes.empty')}</p>
              ) : (
                <div className="fw-rtv-scroll">
                  <table className="fw-rt-table" aria-label={t('routes.tableOf', { name: model.chosen ? model.chosen.name : t('routes.product') })}>
                    <thead>
                      <tr>
                        <th scope="col" className="fw-rt-no">
                          {t('col.step')}
                        </th>
                        <th scope="col">{t('col.department')}</th>
                        <th scope="col" className="fw-rt-num">
                          {t('col.minutes')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {model.rows.map((row) => (
                        <tr key={row.no}>
                          <td className="fw-rt-no">
                            <StepFlag row={row} />
                          </td>
                          <td className="fw-rt-dept">
                            {row.dept ? row.dept.shortName : <span className="fw-rt-old">{row.name || t('routes.noDepartment')}</span>}
                            {row.dept && model.fresh.some((dept) => dept.no === row.dept!.no) ? (
                              <>
                                {' '}
                                <Tag>{t("routes.newDept")}</Tag>
                              </>
                            ) : null}
                          </td>
                          <td className="fw-rt-num">{minutesWords(row.minutes, locale)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {model.rows.length > 0 && <p className="fw-rt-total">{model.total === null ? t('routes.noMinutes') : t('routes.total', { minutes: minutesWords(model.total, locale) })}</p>}

              {model.notes.errors.length > 0 && (
                <Banner tone="warning" title={t('routes.rulesTitle', { count: model.notes.errors.length })}>
                  <ul className="fw-rt-list">
                    {model.notes.errors.map((key) => (
                      <li key={key}>{t(key)}</li>
                    ))}
                  </ul>
                </Banner>
              )}
              {model.notes.warnings.map((key) => (
                <p key={key} className="fw-rt-note">
                  <Info size={14} aria-hidden /> {t(key)}
                </p>
              ))}
              {model.actProblem && <Banner tone="danger" title={t(model.actProblem)} />}
            </div>
          )}
        </Section>

        <Section id="who" title={t('who.title')} icon={<UserCheck size={16} aria-hidden />} tone="blue" info={t('who.info')}>
          <div className="fw-rt-who">
            {(['product', 'model', 'line', 'when'] as const).map((level) => (
              <KeyValue key={level} dense items={[{ label: t(`who.${level}.label`), value: t(`who.${level}.value`) }]} />
            ))}
          </div>
        </Section>

        {ready && freshNames.length > 0 && (
          <Banner
            tone="info"
            title={
              <span>
                <b>{t('routes.fresh', { count: freshNames.length, departments: freshNames.join(t('routes.and')) })}</b> {t('routes.freshFloor')}
              </span>
            }
          />
        )}
      </div>
    </div>
  )
}
