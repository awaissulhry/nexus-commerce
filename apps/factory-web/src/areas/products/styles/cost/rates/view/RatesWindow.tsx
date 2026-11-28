'use client'

import { Info, SlidersHorizontal } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Input, Skeleton, Toggle } from '@nexus/ui/primitives'
import type { Department } from '../../../../../../lib/department/model'
import { DeptChip } from '../../../../../../lib/department/view/DeptChip'
import { Textarea } from '../../../../../../lib/i18n/ds-parts'
import { useT } from '../../../../../../lib/i18n/provider'
import { WindowShell } from '../../../../../../lib/window-shell/view/WindowShell'
import type { Words } from '../../now/model'
import type { LeatherBasis } from '../api'
import '../../now/cost.css'

/**
 * owb-pd5b step 5.4 (S4; design plan § 5zh "The factory's rates"); owb-pd-lm6 (LOOK MATCH, prototype cost.js costModal) — ONE window
 * for every product: the orange head tile, "For every product · only the owner sees them", the line "A change moves the cost now of
 * N products …", ONE € field per department ("The cost of one minute of work, in each department (€)"), then three fields in one row:
 * Planned efficiency, % (the whole factory) · Overhead, % · the leathers (the prototype's "<leather>, % more than <reference>" has no
 * figure on the server: a leather's price is its own on the Materials tab, its yield is kept in Finance › Costing — said there, read
 * only). At the foot, calm: the company switch "One person may keep a cost" (the Owner's rule R59; with a reason; only for the person
 * who may change the costing settings). Read only without that right (Close only). What is typed stays when Save is refused; each
 * refused field says why.
 */

export interface RateRowModel {
  readonly departmentId: string
  readonly dept: Department
  /** The € of one minute as typed (opens with what the department counts with today). */
  readonly cpm: string
  /** What it counts with today (its own rate, else its kind's); null: none known. */
  readonly saved: string | null
}

export interface RatesWindowModel {
  readonly state: 'reading' | 'failed' | 'ready'
  readonly problem: string | null
  /** costing.rates.manage: the fields and the switch. */
  readonly change: boolean
  /** owb-pd8b: the switch is a company's (its own costing settings): not shown for the whole factory. */
  readonly keeper: boolean
  readonly rows: readonly RateRowModel[]
  /** The factory's planned efficiency as typed ('' while the departments differ and nothing is typed). */
  readonly eff: string
  /** The efficiency today: one number, or the lowest and the highest of the departments. */
  readonly effToday: { readonly same: string | null; readonly low: number | null; readonly high: number | null }
  /** How many open products a change moves (null: not known). */
  readonly products: number | null
  readonly overhead: string
  readonly oneKeeper: boolean
  /** The switch as it is saved (a change asks for a reason). */
  readonly oneKeeperSaved: boolean
  readonly reason: string
  readonly leathers: readonly LeatherBasis[]
  /** Refused fields, by field key (`cpm.<id>`, `eff`, `overhead`, `reason`). */
  readonly problems: Readonly<Record<string, Words>>
  readonly held: Words | null
  readonly busy: boolean
  readonly saveProblem: Words | null
  readonly money: (amount: string | null | undefined) => string
}

export interface RatesWindowActions {
  readonly onCpm: (departmentId: string, text: string) => void
  readonly onEff: (text: string) => void
  readonly onOverhead: (text: string) => void
  readonly onOneKeeper: (on: boolean) => void
  readonly onReason: (text: string) => void
  readonly onSave: () => void
  readonly onClose: () => void
  readonly onRetry: () => void
}

export function RatesWindow({ model, actions }: { model: RatesWindowModel; actions: RatesWindowActions }) {
  const t = useT('products-cost')
  const say = (words: Words) => t(words.key, words.params)
  const problem = (key: string) => (model.problems[key] ? say(model.problems[key]!) : undefined)
  const differs = model.effToday.same === null && model.effToday.low !== null
  return (
    <WindowShell
      open
      onClose={actions.onClose}
      size="xl"
      icon={SlidersHorizontal}
      tone="orange"
      title={t('rates.title')}
      subtitle={t('rates.subtitle')}
      act={model.change && model.state === 'ready' ? { words: t('rates.save'), onAct: actions.onSave, held: model.held ? say(model.held) : null, busy: model.busy } : null}
    >
      <div className="fw-ct-rates">
        {model.state === 'reading' && <Skeleton height={160} />}
        {model.state === 'failed' && (
          <Banner
            tone="danger"
            title={t('rates.failed')}
            action={
              <Button size="sm" onClick={actions.onRetry}>
                {t('common.retry')}
              </Button>
            }
          >
            {t(model.problem ?? 'problem.unavailable')}
          </Banner>
        )}
        {model.state === 'ready' && (
          <>
            <Banner tone="info" icon={<Info size={16} aria-hidden />} title={model.products === null ? t('rates.movesAll') : t('rates.movesN', { count: model.products })} />
            {!model.change && <p className="fw-ct-hint">{t('rates.readOnly')}</p>}

            <section className="fw-ct-crfield" aria-labelledby="fw-ct-rates-dept">
              <h3 id="fw-ct-rates-dept" className="fw-ct-crlabel">
                {t('rates.perMinute')}
              </h3>
              {model.rows.length === 0 && <p className="fw-ct-hint">{t('rates.noDepartments')}</p>}
              <div className="fw-ct-crgrid">
                {model.rows.map((row) => (
                  <div key={row.departmentId} className="fw-ct-crate">
                    <DeptChip dept={row.dept} />
                    {model.change ? (
                      <span className="fw-ct-crin">
                        <Input
                          size="sm"
                          inputMode="decimal"
                          prefix="€"
                          maxLength={8}
                          value={row.cpm}
                          aria-label={t('rates.cpmOf', { name: row.dept.shortName })}
                          aria-invalid={problem(`cpm.${row.departmentId}`) ? true : undefined}
                          onChange={(event) => actions.onCpm(row.departmentId, event.target.value)}
                        />
                        {problem(`cpm.${row.departmentId}`) && (
                          <span className="fw-ct-crerr" role="alert">
                            {problem(`cpm.${row.departmentId}`)}
                          </span>
                        )}
                      </span>
                    ) : (
                      <span className="fw-ct-num">{row.saved === null ? '—' : model.money(row.saved)}</span>
                    )}
                  </div>
                ))}
              </div>
            </section>

            <div className="fw-ct-three">
              {model.change ? (
                <Field label={t('rates.eff')} hint={differs ? t('rates.effDiffers', { low: model.effToday.low!, high: model.effToday.high! }) : t('rates.effHint')} error={problem('eff')}>
                  <Input inputMode="numeric" maxLength={6} value={model.eff} placeholder={differs ? `${model.effToday.low}–${model.effToday.high}` : undefined} onChange={(event) => actions.onEff(event.target.value)} />
                </Field>
              ) : (
                <p className="fw-ct-hint">{model.effToday.same !== null ? t('rates.effIs', { pct: Number(model.effToday.same) }) : differs ? t('rates.effDiffersIs', { low: model.effToday.low!, high: model.effToday.high! }) : '—'}</p>
              )}
              {model.change ? (
                <Field label={t('rates.overhead')} hint={t('rates.overheadHint')} error={problem('overhead')}>
                  <Input inputMode="numeric" maxLength={6} value={model.overhead} onChange={(event) => actions.onOverhead(event.target.value)} />
                </Field>
              ) : (
                <p className="fw-ct-hint">{model.overhead ? t('rates.overheadIs', { pct: model.overhead }) : t('rates.noOverhead')}</p>
              )}
              <section className="fw-ct-crfield" aria-labelledby="fw-ct-rates-leather">
                <h3 id="fw-ct-rates-leather" className="fw-ct-crlabel">
                  {t('rates.leathers')}
                </h3>
                {model.leathers.length === 0 ? (
                  <p className="fw-ct-hint">{t('rates.noLeathers')}</p>
                ) : (
                  <ul className="fw-ct-list">
                    {model.leathers.map((leather) => (
                      <li key={leather.id}>
                        <b>{leather.item.name}</b> · {t('rates.yield', { pct: Number(leather.expectedYieldPct) })}
                      </li>
                    ))}
                  </ul>
                )}
                <p className="fw-ct-hint">{t('rates.leathersWhere')}</p>
              </section>
            </div>

            {model.change && model.keeper && (
              <section aria-labelledby="fw-ct-rates-keeper" className="fw-ct-body fw-ct-keeper">
                <label className="fw-ct-name">
                  <Toggle size="sm" checked={model.oneKeeper} onChange={actions.onOneKeeper} />
                  <span id="fw-ct-rates-keeper">
                    <b>{t('rates.oneKeeper')}</b>
                  </span>
                </label>
                <p className="fw-ct-hint">{t(model.oneKeeper ? 'rates.oneKeeperOn' : 'rates.oneKeeperOff')}</p>
                {model.oneKeeper !== model.oneKeeperSaved && (
                  <Field label={t('rates.reason')} required error={problem('reason')}>
                    <Textarea value={model.reason} rows={2} maxLength={200} onChange={(event) => actions.onReason(event.target.value)} />
                  </Field>
                )}
              </section>
            )}
            {model.saveProblem && <Banner tone="danger" title={say(model.saveProblem)} />}
          </>
        )}
      </div>
    </WindowShell>
  )
}
