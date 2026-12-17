'use client'

import { Check, Info, SlidersHorizontal } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Input, Skeleton } from '@nexus/ui/primitives'
import type { Department } from '../../../../../../lib/department/model'
import { DeptFlag } from '../../../../../../lib/department/view/DeptFlag'
import { useT } from '../../../../../../lib/i18n/provider'
import { Note } from '../../../../../../lib/note/Note'
import { WindowShell } from '../../../../../../lib/window-shell/view/WindowShell'
import type { Words } from '../../now/model'
import { rich } from '../../now/view/rich'
import type { LeatherPercent } from '../model'
import '../../now/cost.css'

/**
 * owb-pd5b step 5.4 (S4; design plan § 5zh "The factory's rates"); owb-pd-lm6 (LOOK MATCH, prototype cost.js costModal) — ONE window
 * for every product: the orange head tile, "For every product · only the owner sees them", the line "A change moves the cost now of
 * N products …", ONE € field per department ("The cost of one minute of work, in each department (€)"), then three fields in one row:
 * Planned efficiency, % (the whole factory) · Overhead, % · owr-s4-6 (C10; prototype cost.js:100, 109): each leather's "<leather>, % more
 * than <reference>" — READ ONLY (plan.md § 2), worked out from the leathers' own prices against the product's main leather, with "The
 * main material of a piece." (C8: the company switch "One person may keep a cost" moved to Products › Settings › Costing.) Read only
 * without costing.rates.manage (Close only). What is typed stays when Save is refused; each refused field says why.
 * owr-s4-14c (look round 2 SP-13; prototype js/cost.js:104-110, css/v2.css:1240 `.crgrid`): three departments a row (250 px at least
 * each), each the design's icon FLAG with its short name and no number (lib/department DeptFlag); the note's "cost now" and "kept
 * standard cost" bold; the leathers say "<leather>, % more than <reference>" whenever the window knows the product's main leather
 * (opened from its Cost tab) — still read only (plan.md § 2: one price per leather); "Save the rates" is solid with its check: only a
 * running save holds it (a press with a wrong field says why; with nothing changed it closes: "No rate changed …", cost.js:133).
 * owr-s4-15c (look round 3 SP-13; css/q-office.css:46 `.qo-cr3 .inp{max-width:140px}`): the efficiency and overhead fields 140 px wide;
 * a product with no main leather says so (its Materials tab), not "open the rates from its Cost tab".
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
  /** costing.rates.manage: the fields. */
  readonly change: boolean
  readonly rows: readonly RateRowModel[]
  /** The factory's planned efficiency as typed ('' while the departments differ and nothing is typed). */
  readonly eff: string
  /** The efficiency today: one number, or the lowest and the highest of the departments. */
  readonly effToday: { readonly same: string | null; readonly low: number | null; readonly high: number | null }
  /**
   * owr-b-82 (money wall): the planned efficiency is not in the reader's role (no cost grain: the server leaves it out) — the window then
   * shows no efficiency at all (no field, no line): never "100 %", never "—" as if there were none. Absent: shown.
   */
  readonly effHidden?: boolean
  /** How many open products a change moves (null: not known). */
  readonly products: number | null
  readonly overhead: string
  /**
   * owr-b-81 (money wall): the overhead percent in force is not in the reader's role (no cost grain: the server leaves it out) — the
   * window then shows no overhead at all (no field, no line): never "0 %", never "No overhead yet." Absent: shown.
   */
  readonly overheadHidden?: boolean
  /** owr-f1-b (owr-s4-15c open 2): an overhead rule in force on the product, in the rates card's words; null / absent: none (or not known). */
  readonly overheadRule?: Words | null
  /** owr-s4-6 (C10): the reference leather (the product's main one; null: no product, the rows carry no %) and every other leather. */
  readonly reference: string | null
  /** owr-s4-15c (SP-13): opened from the Cost tab of a product that has no main leather yet (the Cost tab knows none). */
  readonly noMainLeather?: boolean
  /** owr-s4-20b (SP-13 a): opened from a product's Cost tab — while its main leather is not read, the leathers carry no hint. */
  readonly fromProduct?: boolean
  readonly leathers: readonly LeatherPercent[]
  /** Refused fields, by field key (`cpm.<id>`, `eff`, `overhead`). */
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
  readonly onSave: () => void
  readonly onClose: () => void
  readonly onRetry: () => void
}

/**
 * owr-f1-b (owr-s4-15c open 2; honest UI): the Overhead field's hint — the design's words (cost.js:108 "Rent, power, the office. From 0
 * to 300."), then, while an overhead rule is in force on the product, that rule in the rates card's own words (the same fact).
 */
export function OverheadHint({ rule }: { rule?: Words | null }) {
  const t = useT('products-cost')
  if (!rule) return <>{t('rates.overheadHint')}</>
  return (
    <>
      {t('rates.overheadHint')} {rich(t('rates.overheadRule', { overhead: t(rule.key, rule.params) }))}
    </>
  )
}

/**
 * owr-s4-29 (F1, named by owr-f1-b; honest UI): the READ-ONLY overhead line (a person without the costing right sees no field) says the
 * same as the field's hint: the overhead in force, then, on a line of its own, the rule in force on the product in the rates card's words.
 */
export function OverheadLine({ overhead, rule }: { overhead: string; rule?: Words | null }) {
  const t = useT('products-cost')
  return (
    <p className="fw-ct-hint">
      {overhead ? t('rates.overheadIs', { pct: overhead }) : t('rates.noOverhead')}
      {rule ? (
        <>
          <br />
          {rich(t('rates.overheadRule', { overhead: t(rule.key, rule.params) }))}
        </>
      ) : null}
    </p>
  )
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
      // owr-s4-17 (BASE owr-b-18): the design's width — prototype js/cost.js:104 `modal wide` = 860 px (css/v2.css:408), not the DS xl 920
      width={860}
      icon={SlidersHorizontal}
      tone="orange"
      title={t('rates.title')}
      subtitle={t('rates.subtitle')}
      act={model.change && model.state === 'ready' ? { words: t('rates.save'), onAct: actions.onSave, held: model.held ? say(model.held) : null, busy: model.busy, icon: <Check size={14} /> } : null}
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
            {/* owr-s4-13 (look S4 K1): the design's note (lib/note; prototype js/cost.js:105 `<div class="note info">{info}<div class="body">…`) */}
            <Note tone="info" icon={<Info />}>
              {rich(model.products === null ? t('rates.movesAll') : t('rates.movesN', { count: model.products }))}
            </Note>
            {!model.change && <p className="fw-ct-hint">{t('rates.readOnly')}</p>}

            <section className="fw-ct-crfield" aria-labelledby="fw-ct-rates-dept">
              <h3 id="fw-ct-rates-dept" className="fw-ct-crlabel">
                {t('rates.perMinute')}
              </h3>
              {model.rows.length === 0 && <p className="fw-ct-hint">{t('rates.noDepartments')}</p>}
              <div className="fw-ct-crgrid">
                {model.rows.map((row) => (
                  <div key={row.departmentId} className="fw-ct-crate">
                    <DeptFlag dept={row.dept} />
                    {model.change ? (
                      <span className="fw-ct-crin">
                        <Input
                          size="sm"
                          inputMode="decimal"
                          prefix="€"
                          affix="outside"
                          className="fw-money-input"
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
              {model.effHidden ? null : model.change ? (
                <Field label={t('rates.eff')} hint={differs ? t('rates.effDiffers', { low: model.effToday.low!, high: model.effToday.high! }) : t('rates.effHint')} error={problem('eff')}>
                  <Input fieldClassName="fw-ct-in140" inputMode="numeric" maxLength={6} value={model.eff} placeholder={differs ? `${model.effToday.low}–${model.effToday.high}` : undefined} onChange={(event) => actions.onEff(event.target.value)} />
                </Field>
              ) : (
                <p className="fw-ct-hint">{model.effToday.same !== null ? t('rates.effIs', { pct: Number(model.effToday.same) }) : differs ? t('rates.effDiffersIs', { low: model.effToday.low!, high: model.effToday.high! }) : '—'}</p>
              )}
              {model.overheadHidden ? null : model.change ? (
                <Field label={t('rates.overhead')} hint={<OverheadHint rule={model.overheadRule} />} error={problem('overhead')}>
                  <Input fieldClassName="fw-ct-in140" inputMode="numeric" maxLength={6} value={model.overhead} onChange={(event) => actions.onOverhead(event.target.value)} />
                </Field>
              ) : (
                <OverheadLine overhead={model.overhead} rule={model.overheadRule} />
              )}
              {/* owr-s4-6 (C10): each leather against the reference, read only — no field to type (plan.md § 2). owr-s4-14c (SP-13; cost.js:109):
                  "<leather>, % more than <reference>" whenever the reference is known (the Cost tab passes the product's main leather).
                  owr-s4-15c (look round 3 SP-13): opened from a Cost tab of a product with no main leather, the hint says so and where to
                  choose it (was: "open the rates from its Cost tab" — it WAS opened there); from Settings (no product) it stays. */}
              {model.leathers.map((leather) => (
                <div key={leather.id} className="fw-ct-crfield">
                  <span className="fw-ct-crlabel">{model.reference ? t(leather.pct !== null && leather.pct < 0 ? 'rates.leatherLess' : 'rates.leatherMore', { leather: leather.name, reference: model.reference }) : leather.name}</span>
                  <span className="fw-ct-num">{leather.pct === null ? (model.reference ? t('rates.leatherNoPrice') : '—') : t('rates.leatherPct', { pct: Math.abs(leather.pct) })}</span>
                  {/* owr-s4-20b (look round 4 SP-13 a): the reference is the ONE main-material rule's (the Cost tab); from a product whose
                      leathers are not read yet nothing is said — never Settings' "open the rates from its Cost tab" */}
                  {(model.reference || model.noMainLeather || !model.fromProduct) && <small className="fw-ct-hint">{model.reference ? t('rates.leatherHint') : model.noMainLeather ? t('rates.leatherNoMain') : t('rates.leatherNoReference')}</small>}
                </div>
              ))}
            </div>

            {model.saveProblem && <Banner tone="danger" title={say(model.saveProblem)} />}
          </>
        )}
      </div>
    </WindowShell>
  )
}
