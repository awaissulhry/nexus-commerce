'use client'

import { useMemo, useState } from 'react'
import { Field } from '@nexus/ui/components'
import { Button, Input } from '@nexus/ui/primitives'
import { Modal } from '../../../../../lib/i18n/ds-parts'
import { typedShown } from '../../../../../lib/i18n/typed-decimal'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import type { QuoteDetail } from '../../api'
import { costsTyped, marginAt, percent, productsWithoutCost, unitPrice } from '../../model'

/**
 * "What does it cost to make?": one number for each product of this quote whose cost nobody knows yet. It is an estimate for this quote alone, the
 * product stays as it is. With it the margin is known, and the quote goes out without an approval when the margin is enough. An emptied field takes a
 * number back that was written by hand.
 */
export function CostWindow({ quote, seesMargin, busy, onClose, onSave }: { quote: QuoteDetail; seesMargin: boolean; busy: boolean; onClose: () => void; onSave?: (costs: readonly { styleId: string; unitCost: string | null }[]) => Promise<boolean> }) {
  const t = useT('sales')
  const locale = useLocale()
  // The products as they stood when the window opened: a save of one of them does not take its field away.
  const [products] = useState(() => productsWithoutCost(quote, true))
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>(() => Object.fromEntries(products.map((product) => [product.styleId, product.unitCost === null ? '' : typedShown(product.unitCost, locale)])))
  const [refused, setRefused] = useState(false)
  const read = useMemo(() => costsTyped(products, typed), [products, typed])
  const floor = quote.current.marginFloorPct ?? quote.approval.marginFloorPct ?? null
  const currency = quote.current.currency
  const held = busy ? t('held.busy') : read.wrong ? t('cost.held.number') : read.changes.length === 0 ? t('cost.held.none') : null
  const go = () => {
    if (held) return
    setRefused(false)
    void onSave?.(read.changes).then((done) => (done ? onClose() : setRefused(true)))
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={products.length === 1 ? t('cost.titleOf', { product: products[0]!.name }) : t('cost.title')}
      size="md"
      footer={
        <>
          <Button onClick={onClose}>{t('common.back')}</Button>
          <Button variant="primary" heldReason={held} onClick={go}>
            {t('cost.go')}
          </Button>
        </>
      }
    >
      <form
        className="fw-quo-dialog"
        onSubmit={(event) => {
          event.preventDefault()
          go()
        }}
      >
        <p className="fw-quo-hint">{t('cost.body')}</p>
        {products.map((product, index) => {
          const cost = read.byStyle[product.styleId] ?? null
          const margin = seesMargin && cost !== null ? marginAt(product.netUnit, cost) : null
          return (
            <Field key={product.styleId} label={products.length === 1 ? t('cost.field') : `${product.code} · ${product.name}`} hint={margin === null ? t('cost.hint') : undefined}>
              <Input
                {...(index === 0 ? { 'data-autofocus': true } : {})}
                inputMode="decimal"
                prefix={currency === 'EUR' ? '€' : currency}
                placeholder={t('cost.placeholder')}
                value={typed[product.styleId] ?? ''}
                onChange={(event) => setTyped((all) => ({ ...all, [product.styleId]: event.target.value }))}
              />
              {margin !== null && (
                <span className="fw-quo-hint" role="status">
                  {t('cost.margin', { price: unitPrice(product.netUnit, currency, locale), pct: percent(margin, locale) })}{' '}
                  {floor === null ? null : Number(margin) < Number(floor) ? t('cost.under', { floor: percent(floor, locale) }) : t(quote.approval.another ? 'cost.overSeen' : 'cost.over', { floor: percent(floor, locale) })}
                </span>
              )}
            </Field>
          )
        })}
        {refused && (
          <p className="fw-quo-hint" role="alert">
            {t('cost.refused')}
          </p>
        )}
        {/* Enter saves: the button that does it stands in the foot. */}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </Modal>
  )
}
