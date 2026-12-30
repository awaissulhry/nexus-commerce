'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, Layers, Pencil, RotateCcw, X } from 'lucide-react'
import { FloorButton, QuantityPad, ScanInput } from '@nexus/ui/floor'
import { muchMore } from '@nexus/factory-domain/inventory/stock-now/for-work'
import { Modal } from '../../../../lib/i18n/ds-parts'
import type { Translate } from '../../../../lib/i18n/messages'
import { useT } from '../../../../lib/i18n/provider'
import { SAME_PLACE } from '../../../frame/same-place'
import { amount, dotted, own, unitAlone, WAREHOUSE_NS } from '../../../warehouse/view/parts'
import { basketNameOf } from '../../model'
import { BASKET_NS, useFloorWindowLabels } from '../../parts'
import type { UsedGone, UsedHide, UsedMaterial, UsedNumber } from '../api'
import type { UsedState } from '../store'
import './used.css'

/**
 * "All used?" at the foot, above the Undo bar: the basket, what leaves the stock with a yes, and one big Yes. A hide goes whole, so it stands
 * there with its number and its whole size, and the plan beside it. "Other…" opens the pad for what is measured and the hides for leather;
 * where nobody can say which hide it was, that is the question. After the answer: what left the stock, with its way back. A cross closes it;
 * nothing waits for it. View only.
 */

export type UsedAct =
  | { readonly type: 'yes' }
  | { readonly type: 'open' }
  | { readonly type: 'back' }
  | { readonly type: 'numbers'; readonly numbers: readonly UsedNumber[]; readonly sure: boolean }
  | { readonly type: 'undo' }
  | { readonly type: 'close' }

const keyOf = (row: Pick<UsedMaterial, 'itemId' | 'itemColourId'>): string => `${row.itemId}|${row.itemColourId ?? ''}`
const nameOf = (row: Pick<UsedMaterial, 'name' | 'colour'>): string => [row.name, row.colour].filter(Boolean).join(', ')
const MOST = 99_999
/** So many hides stand there to tap; another one by its number. */
const SHOWN = 12
const toHundredth = (value: string): number => Math.round(Number(value) * 100) / 100
/** Who cut it says which hide: nobody guesses. */
const asksWhich = (row: UsedMaterial): boolean => row.byHide && row.hideIds.length === 0

interface Say {
  readonly t: Translate
  readonly tu: Translate
  readonly locale: string
}
/** A number and its unit stay on one line: "100,8" at the end of one and "ft²" on the next is read as two things. */
const whole = (...of: Parameters<typeof amount>): string => amount(...of).replace(/ /g, '\u00a0')
/** "1 whole hide H-0012, 50 ft² (planned 30.14 ft²)", "5 m", or "which hide?". */
export function usedWords(row: UsedMaterial, { t, tu, locale }: Say): string {
  const planned = whole(tu, row.planned, row.uom, locale)
  if (asksWhich(row)) return t('used.whichHide', { planned })
  const quantity = whole(tu, row.quantity, row.uom, locale)
  const codes = row.hides.filter((hide) => row.hideIds.includes(hide.hideId)).map((hide) => own(hide.code, locale))
  if (row.byHide) return t('used.whole', { count: codes.length, codes: codes.join(', '), quantity, planned })
  return toHundredth(row.quantity) === toHundredth(row.planned) ? quantity : t('used.ofPlan', { quantity, planned })
}
const goneWords = (row: UsedGone, { t, tu, locale }: Say): string => {
  const quantity = whole(tu, row.quantity, row.uom, locale)
  return row.hides > 0 ? t('used.hides', { count: row.hides, codes: row.hideCodes.map((code) => own(code, locale)).join(', '), quantity }) : quantity
}

/** It comes a moment after the Done and moves what stood there: a finger that was on its way to a basket answers nothing. `came`: when it came; null: now. */
export const justCame = (came: number | null, now: number): boolean => came === null || now - came < SAME_PLACE.bounceMs

export function UsedCard({ used, locale, onAct }: { readonly used: UsedState; readonly locale: string; readonly onAct: (act: UsedAct) => void }) {
  const t = useT(BASKET_NS)
  const tu = useT('floor-issue')
  const say: Say = { t, tu, locale }
  const came = useRef<number | null>(null)
  useEffect(() => {
    came.current = Date.now()
  }, [used.bundleId])
  const before = used.step === 'before'
  const said = used.step === 'said' || before
  const which = used.materials.some(asksWhich)
  const waits = used.busy ? t('homePage.loading') : null
  const title = before ? 'used.before' : said ? (used.gone.length > 0 ? 'used.said' : 'used.saidNone') : 'used.ask'
  return (
    <>
      <section className="fw-bk-used" role="status" aria-label={t(title)} data-said={said || undefined} onClickCapture={(event) => (event.detail > 0 && justCame(came.current, Date.now()) ? event.stopPropagation() : undefined)}>
        <Layers className="fw-bk-used-icon" aria-hidden="true" />
        <div className="fw-bk-used-what">
          <p className="fw-bk-used-ask">
            <bdi className="fw-bk-code">{basketNameOf(used.code)}</bdi> {t(title)}
          </p>
          <ul>
            {said
              ? used.gone.map((row) => (
                  <li key={keyOf(row)}>
                    <span>{own(nameOf(row), locale)}</span> <b>{goneWords(row, say)}</b>
                    {Number(row.short) > 0 ? <> {t('used.short', { quantity: whole(tu, row.short, row.uom, locale) })}</> : null}
                  </li>
                ))
              : used.materials.map((row) => (
                  <li key={keyOf(row)}>
                    <span>{own(nameOf(row), locale)}</span> <b>{usedWords(row, say)}</b>
                  </li>
                ))}
            {before ? <li>{t('used.beforeHow')}</li> : null}
            {said ? used.left.map((row) => <li key={keyOf(row)}>{t('used.left', { name: own(nameOf(row), locale) })}</li>) : null}
          </ul>
          {used.failed ? <p className="fw-bk-used-failed">{t(`used.failed.${used.failed}`)}</p> : null}
        </div>
        <div className="fw-bk-used-acts">
          {said ? (
            used.actId ? (
              <FloorButton size="md" variant="secondary" className="fw-bk-inl" icon={<RotateCcw className="fw-bk-mirror" />} heldReason={waits} onClick={() => onAct({ type: 'undo' })}>
                {t('used.undo')}
              </FloorButton>
            ) : null
          ) : which ? (
            <FloorButton size="md" variant="primary" className="fw-bk-inl fw-bk-used-yes" icon={<Layers />} heldReason={waits} onClick={() => onAct({ type: 'open' })}>
              {t('used.sayHide')}
            </FloorButton>
          ) : (
            <>
              <FloorButton size="md" variant="secondary" className="fw-bk-inl" heldReason={waits} onClick={() => onAct({ type: 'open' })}>
                {t('used.other')}
              </FloorButton>
              <FloorButton size="md" variant="primary" className="fw-bk-inl fw-bk-used-yes" icon={<Check />} heldReason={waits} onClick={() => onAct({ type: 'yes' })}>
                {t('used.yes')}
              </FloorButton>
            </>
          )}
          <FloorButton size="md" variant="secondary" className="fw-bk-inl fw-bk-sq" icon={<X />} aria-label={t('used.close')} onClick={() => onAct({ type: 'close' })} />
        </div>
      </section>
      {used.step === 'numbers' ? <Numbers used={used} locale={locale} onAct={onAct} /> : null}
    </>
  )
}

/** What was said of one material: a number, or the hides. */
type Values = Readonly<Record<string, number | null | readonly string[]>>
const isHides = (value: Values[string] | undefined): value is readonly string[] => Array.isArray(value)

/** What the window sends: every leather by its hides, as they stand here; of what is measured only what is not as planned, for that goes to the last digit. */
export function numbersOf(materials: readonly UsedMaterial[], values: Values): UsedNumber[] {
  return materials.flatMap((row): UsedNumber[] => {
    const value = values[keyOf(row)]
    const of = { itemId: row.itemId, itemColourId: row.itemColourId }
    if (isHides(value)) return [{ ...of, hideIds: value }]
    return value === toHundredth(row.quantity) ? [] : [{ ...of, quantity: String(value ?? 0) }]
  })
}
/** The numbers that are asked once more: far more than the plan. */
export const slipsOf = (materials: readonly UsedMaterial[], values: Values): readonly UsedMaterial[] =>
  materials.filter((row) => {
    const value = values[keyOf(row)]
    return typeof value === 'number' && value !== toHundredth(row.quantity) && muchMore(String(value), row.planned)
  })

/** A number for each material, or the hides of a leather: the plan's stands there; the first digit replaces it. */
function Numbers({ used, locale, onAct }: { readonly used: UsedState; readonly locale: string; readonly onAct: (act: UsedAct) => void }) {
  const t = useT(BASKET_NS)
  const tu = useT('floor-issue')
  const tw = useT(WAREHOUSE_NS)
  const labels = useFloorWindowLabels()
  const [values, setValues] = useState<Values>(() => Object.fromEntries(used.materials.map((row) => [keyOf(row), row.byHide ? row.hideIds : toHundredth(row.quantity)])))
  const [at, setAt] = useState(keyOf(used.materials.find(asksWhich) ?? used.materials[0]!))
  const [slips, setSlips] = useState<readonly UsedMaterial[]>([])
  const row = used.materials.find((one) => keyOf(one) === at) ?? used.materials[0]!
  const value = values[keyOf(row)] ?? null
  const said = (one: UsedMaterial): string => {
    const now = values[keyOf(one)]
    if (!isHides(now)) return now === null || now === undefined ? '…' : whole(tu, now, one.uom, locale)
    return now.length === 0 ? '…' : one.hides.filter((hide) => now.includes(hide.hideId)).map((hide) => own(hide.code, locale)).join(', ')
  }
  const held = used.busy
    ? t('homePage.loading')
    : used.materials.some((one) => asksWhich(one) && (values[keyOf(one)] as readonly string[]).length === 0)
      ? t('used.sayHideFirst')
      : used.materials.some((one) => values[keyOf(one)] === null)
        ? tw('pad.empty')
        : null
  const send = (sure: boolean) => onAct({ type: 'numbers', numbers: numbersOf(used.materials, values), sure })
  const confirm = () => {
    const far = slipsOf(used.materials, values)
    return far.length > 0 ? setSlips(far) : send(false)
  }
  const title = t(isHides(value) ? 'used.howHide' : 'used.how', { code: basketNameOf(used.code) })
  return (
    <Modal open onClose={() => onAct({ type: 'back' })} title={title} size="lg" sheet className="fw-floor-dialog" labels={labels}>
      {slips.length > 0 ? (
        <div className="fw-floor-dialog-body" role="alert">
          {slips.map((one) => (
            <p key={keyOf(one)} className="fw-bk-used-slip">
              <span>{own(nameOf(one), locale)}</span>
              <b>{t('used.slip', { quantity: whole(tu, values[keyOf(one)] as number, one.uom, locale) })}</b>
              <span>{t('used.slipPlan', { planned: whole(tu, one.planned, one.uom, locale) })}</span>
            </p>
          ))}
          <FloorButton size="lg" variant="primary" block icon={<Pencil />} onClick={() => (setAt(keyOf(slips[0]!)), setSlips([]))}>
            {t('used.slipBack')}
          </FloorButton>
          <FloorButton size="lg" variant="secondary" block icon={<Check />} heldReason={used.busy ? t('homePage.loading') : null} onClick={() => send(true)}>
            {t('used.slipRight')}
          </FloorButton>
          {used.failed ? <p className="fw-bk-used-failed">{t(`used.failed.${used.failed}`)}</p> : null}
        </div>
      ) : (
        <div className="fw-floor-dialog-body">
          {used.materials.length > 1 ? (
            <div className="fw-bk-used-rows" role="group" aria-label={t('used.which')}>
              {used.materials.map((one) => (
                <FloorButton key={keyOf(one)} size="md" block variant={keyOf(one) === keyOf(row) ? 'primary' : 'secondary'} aria-pressed={keyOf(one) === keyOf(row)} onClick={() => setAt(keyOf(one))}>
                  {`${nameOf(one)}: ${said(one)}`}
                </FloorButton>
              ))}
            </div>
          ) : null}
          {isHides(value) ? (
            <Hides key={keyOf(row)} row={row} chosen={value} locale={locale} onChange={(next) => setValues((now) => ({ ...now, [keyOf(row)]: next }))} />
          ) : (
            <QuantityPad
              key={keyOf(row)}
              label={nameOf(row)}
              unit={unitAlone(tu, value ?? 0, row.uom, locale)}
              value={value}
              onChange={(next) => setValues((now) => ({ ...now, [keyOf(row)]: next }))}
              min={0}
              max={MOST}
              decimals={2}
              decimalSeparator={locale === 'it' ? ',' : '.'}
              separatorLabel={tw('pad.separator')}
              decrementLabel={tw('one.less')}
              incrementLabel={tw('one.more')}
              clearLabel={tw('pad.clear')}
              backLabel={tw('pad.back')}
              emptyLabel={tw('pad.empty')}
              rangeLabel={() => t('used.range')}
            />
          )}
          <FloorButton size="lg" variant="primary" block icon={<Check />} heldReason={held} onClick={confirm}>
            {tw('pad.ok')}
          </FloorButton>
          {used.failed ? <p className="fw-bk-used-failed">{t(`used.failed.${used.failed}`)}</p> : null}
        </div>
      )}
    </Modal>
  )
}

/** A hide's number as it is typed or scanned: the end of what its label says, whatever stands before it. */
const plain = (code: string): string => code.replace(/[^0-9a-z]/gi, '').toUpperCase()
export const hideOfScan = (hides: readonly UsedHide[], code: string): UsedHide | null => {
  const typed = plain(code)
  if (typed.length === 0) return null
  return hides.find((hide) => plain(hide.code) === typed) ?? hides.find((hide) => typed.endsWith(plain(hide.code))) ?? null
}

/** Which hides were cut: tapped, or their label scanned. */
function Hides({ row, chosen, locale, onChange }: { readonly row: UsedMaterial; readonly chosen: readonly string[]; readonly locale: string; readonly onChange: (next: readonly string[]) => void }) {
  const t = useT(BASKET_NS)
  const tu = useT('floor-issue')
  const [missed, setMissed] = useState<string | null>(null)
  const put = (hideId: string) => onChange(chosen.includes(hideId) ? chosen.filter((id) => id !== hideId) : [...chosen, hideId])
  const scanned = (code: string) => {
    const hide = hideOfScan(row.hides, code)
    setMissed(hide ? null : code)
    if (hide && !chosen.includes(hide.hideId)) onChange([...chosen, hide.hideId])
  }
  const shown = row.hides.filter((hide, index) => index < SHOWN || chosen.includes(hide.hideId))
  return (
    <div className="fw-bk-used-hides">
      <ScanInput label={t('used.scanHide')} scannedLabel={(code) => t('used.scanned', { code })} onScan={scanned} />
      {missed !== null ? (
        <p className="fw-bk-used-failed" role="alert">
          {t('used.noHide', { code: own(missed, locale) })}
        </p>
      ) : null}
      <div className="fw-bk-used-rows" role="group" aria-label={nameOf(row)}>
        {shown.map((hide) => (
          <FloorButton key={hide.hideId} size="md" block variant={chosen.includes(hide.hideId) ? 'primary' : 'secondary'} aria-pressed={chosen.includes(hide.hideId)} icon={chosen.includes(hide.hideId) ? <Check /> : undefined} onClick={() => put(hide.hideId)}>
            {dotted([hide.code, whole(tu, hide.quantity, row.uom, locale), hide.lot && t('used.lot', { code: hide.lot }), hide.place], locale)}
          </FloorButton>
        ))}
      </div>
      {row.hides.length > shown.length ? <p>{t('used.moreHides', { count: row.hides.length - shown.length })}</p> : null}
    </div>
  )
}
