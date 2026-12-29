'use client'

import { useState } from 'react'
import { Check, Layers, RotateCcw, X } from 'lucide-react'
import { FloorButton, QuantityPad } from '@nexus/ui/floor'
import { Modal } from '../../../../lib/i18n/ds-parts'
import type { Translate } from '../../../../lib/i18n/messages'
import { useT } from '../../../../lib/i18n/provider'
import { amount, own, unitAlone, WAREHOUSE_NS } from '../../../warehouse/view/parts'
import { basketNameOf } from '../../model'
import { BASKET_NS, useFloorWindowLabels } from '../../parts'
import type { UsedMaterial, UsedNumber } from '../api'
import type { UsedState } from '../store'
import './used.css'

/**
 * "All used?" at the foot, above the Undo bar: the basket, what it used by the plan, and one big Yes. "Other…" opens the pad: a number for
 * each material. After the answer: what left the stock, with Undo. A cross closes it; nothing waits for it. View only.
 */

export type UsedAct = { readonly type: 'yes' } | { readonly type: 'open' } | { readonly type: 'back' } | { readonly type: 'numbers'; readonly numbers: readonly UsedNumber[] } | { readonly type: 'undo' } | { readonly type: 'close' }

const keyOf = (row: Pick<UsedMaterial, 'itemId' | 'itemColourId'>): string => `${row.itemId}|${row.itemColourId ?? ''}`
const nameOf = (row: UsedMaterial): string => [row.name, row.colour].filter(Boolean).join(', ')
const MOST = 99_999

/** "2 hides, 60.3 ft²", or "5 m". */
export function usedWords(row: UsedMaterial, t: Translate, tu: Translate, locale: string): string {
  const quantity = amount(tu, row.quantity, row.uom, locale)
  return row.hides > 0 ? t('used.hides', { count: row.hides, quantity }) : quantity
}

export function UsedCard({ used, locale, onAct }: { readonly used: UsedState; readonly locale: string; readonly onAct: (act: UsedAct) => void }) {
  const t = useT(BASKET_NS)
  const tu = useT('floor-issue')
  const said = used.step === 'said'
  const waits = used.busy ? t('homePage.loading') : null
  return (
    <>
      <section className="fw-bk-used" role="status" aria-label={t(said ? 'used.said' : 'used.ask')} data-said={said || undefined}>
        <Layers className="fw-bk-used-icon" aria-hidden="true" />
        <div className="fw-bk-used-what">
          <p className="fw-bk-used-ask">
            <bdi className="fw-bk-code">{basketNameOf(used.code)}</bdi> {t(said ? 'used.said' : 'used.ask')}
          </p>
          <ul>
            {used.materials.map((row) => (
              <li key={keyOf(row)}>
                <span>{own(nameOf(row), locale)}</span> <b>{usedWords(row, t, tu, locale)}</b>
              </li>
            ))}
          </ul>
          {used.failed ? <p className="fw-bk-used-failed">{t(`used.failed.${used.failed}`)}</p> : null}
        </div>
        <div className="fw-bk-used-acts">
          {said ? (
            <FloorButton size="md" variant="secondary" className="fw-bk-inl" icon={<RotateCcw className="fw-bk-mirror" />} heldReason={waits} onClick={() => onAct({ type: 'undo' })}>
              {t('used.undo')}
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

/** A number for each material: the plan's stands there; the first digit replaces it. */
function Numbers({ used, locale, onAct }: { readonly used: UsedState; readonly locale: string; readonly onAct: (act: UsedAct) => void }) {
  const t = useT(BASKET_NS)
  const tu = useT('floor-issue')
  const tw = useT(WAREHOUSE_NS)
  const labels = useFloorWindowLabels()
  const [values, setValues] = useState<Readonly<Record<string, number | null>>>(() => Object.fromEntries(used.materials.map((row) => [keyOf(row), Math.round(Number(row.quantity) * 100) / 100])))
  const [at, setAt] = useState(keyOf(used.materials[0]!))
  const row = used.materials.find((one) => keyOf(one) === at) ?? used.materials[0]!
  const value = values[keyOf(row)] ?? null
  const empty = used.materials.some((one) => values[keyOf(one)] === null)
  // What nobody touched goes as planned, to the last digit.
  const numbers = (): UsedNumber[] =>
    used.materials.flatMap((one) => (values[keyOf(one)] === Math.round(Number(one.quantity) * 100) / 100 ? [] : [{ itemId: one.itemId, itemColourId: one.itemColourId, quantity: String(values[keyOf(one)] ?? 0) }]))
  return (
    <Modal open onClose={() => onAct({ type: 'back' })} title={t('used.how', { code: basketNameOf(used.code) })} size="lg" sheet className="fw-floor-dialog" labels={labels}>
      <div className="fw-floor-dialog-body">
        {used.materials.length > 1 ? (
          <div className="fw-bk-used-rows" role="group" aria-label={t('used.which')}>
            {used.materials.map((one) => (
              <FloorButton key={keyOf(one)} size="md" block variant={keyOf(one) === keyOf(row) ? 'primary' : 'secondary'} aria-pressed={keyOf(one) === keyOf(row)} onClick={() => setAt(keyOf(one))}>
                {`${nameOf(one)}: ${values[keyOf(one)] === null ? '…' : amount(tu, values[keyOf(one)] ?? 0, one.uom, locale)}`}
              </FloorButton>
            ))}
          </div>
        ) : null}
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
        <FloorButton size="lg" variant="primary" block icon={<Check />} heldReason={used.busy ? t('homePage.loading') : empty ? tw('pad.empty') : null} onClick={() => onAct({ type: 'numbers', numbers: numbers() })}>
          {tw('pad.ok')}
        </FloorButton>
        {used.failed ? <p className="fw-bk-used-failed">{t(`used.failed.${used.failed}`)}</p> : null}
      </div>
    </Modal>
  )
}
