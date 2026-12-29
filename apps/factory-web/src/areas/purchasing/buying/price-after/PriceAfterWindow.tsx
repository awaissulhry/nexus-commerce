'use client'

import { Coins } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Input, Skeleton } from '@nexus/ui/primitives'
import { formatDate } from '../../../../lib/i18n/format'
import { useLocale } from '../../../../lib/i18n/provider'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { counted, wordFor } from '@nexus/factory-domain/product/units/words'
import type { NoInvoice } from '@nexus/factory-domain/purchasing/price-after/price-after'
import { dayAt, money, quantity } from '../../../_shared/buying/model'
import { oneDot } from '../model'
import { useBuyingWords } from '../words'
import { missing, sumOf, total, twoWays, worthOf, type PriceFacts } from './model'
import type { PriceWindowState } from './use-price-after'
import '../buying-now.css'

/**
 * "The price of these goods": what is here, thing by thing, and one field each. What this supplier had agreed, asked last or we usually pay stands
 * there already, or the price of the invoice that came. The press says the sum; what it does is said in one line above it. View only.
 */
export function PriceAfterWindow({ model, onType, onUnpaid, onPress, onRetry, onClose }: { readonly model: PriceWindowState; readonly onType: (lineId: string, text: string) => void; /** Nothing is paid for it, and why; undefined: it has a price. */ readonly onUnpaid: (lineId: string, why: NoInvoice | undefined) => void; readonly onPress: () => void; readonly onRetry: () => void; readonly onClose: () => void }) {
  const t = useBuyingWords()
  const locale = useLocale()
  const { facts, typed, unpaid } = model
  const open = facts ? missing(facts, typed, unpaid) : 0
  const sum = facts ? money(total(facts, typed, unpaid), facts.currency, locale) : ''
  const from = new Set(facts?.lines.flatMap((line) => (line.priceFrom && !unpaid[line.id] && (typed[line.id] ?? '') !== '' ? [line.priceFrom] : [])) ?? [])
  const first = facts?.lines.find((line) => sumOf(line, typed, unpaid, facts.currency) === null)?.id ?? facts?.lines[0]?.id
  const allFree = facts !== null && facts.lines.length > 0 && facts.lines.every((line) => unpaid[line.id])
  return (
    <WindowShell
      open
      onClose={onClose}
      width={760}
      icon={Coins}
      tone="violet"
      title={t('price.title')}
      subtitle={facts ? [facts.supplier.name, facts.receipt?.name ?? facts.order?.number, facts.cameOn ? t('price.came', { day: formatDate(dayAt(facts.cameOn), { locale }) }) : null].filter(Boolean).join(' · ') : t('window.reading')}
      closeHeld={model.busy ? t('window.busy') : null}
      act={{ words: open === 0 && facts ? (allFree ? t('price.pressFree') : t('price.press', { sum })) : t('price.pressBare'), onAct: onPress, held: facts === null ? t('window.reading') : open > 0 ? t('price.missing', { count: open }) : null, busy: model.busy }}
      leave={false}
    >
      {model.failed ? (
        <Banner
          tone="danger"
          title={t('window.readFailed')}
          action={
            <Button size="sm" onClick={onRetry}>
              {t('again')}
            </Button>
          }
        />
      ) : facts === null ? (
        <div className="fw-bn-stack" aria-busy>
          <Skeleton height={28} />
          <Skeleton height={64} />
        </div>
      ) : (
        <form
          className="fw-bn-stack"
          onSubmit={(event) => {
            event.preventDefault()
            onPress()
          }}
        >
          {model.problem ? <Banner tone="danger" title={t(model.problem.key, model.problem.params)} /> : null}
          {facts.standing ? <Banner tone="warning" title={t('price.standing', { supplier: facts.supplier.name })} /> : null}
          {facts.lines.length === 0 ? <Banner tone="info" title={t('price.nothing')} /> : null}
          <div className="fw-bn-box">
            <table className="fw-bn-table fw-bn-lines">
              <thead>
                <tr>
                  <th scope="col">{t('col.what')}</th>
                  <th scope="col" className="fw-bn-num">
                    {t('price.for')}
                  </th>
                  <th scope="col" className="fw-bn-num">
                    {t('col.sum')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {facts.lines.map((line) => {
                  const why = unpaid[line.id]
                  const own = sumOf(line, typed, unpaid, facts.currency)
                  const unit = t(`uom.${line.uom}`)
                  const doubt = twoWays(typed[line.id])
                  return (
                    <tr key={line.id}>
                      <td>
                        <b>{[line.item.name, line.colour?.name].filter(Boolean).join(', ')}</b>
                        <span className="fw-bn-hint">{counted(quantity(line.quantity, locale), unit)}</span>
                      </td>
                      <td className="fw-bn-num" data-label={t('price.for')}>
                        <span className="fw-bn-said">
                          {why ? (
                            <span>{why === 'GIFT' ? t('price.free.GIFT') : t('price.free.REPLACEMENT', { claim: line.replaces!.claim.number })}</span>
                          ) : (
                            <>
                              <span className="fw-bn-amount">
                                <Input size="sm" inputMode="decimal" autoFocus={line.id === first} disabled={model.busy} suffix={facts.currency === 'EUR' ? '€' : facts.currency} aria-label={t('price.of', { thing: line.item.name, unit })} aria-invalid={(typed[line.id] ?? '').trim() !== '' && own === null} value={typed[line.id] ?? ''} onChange={(event) => onType(line.id, event.target.value)} />
                                <span className="fw-bn-hint">{t('price.per', { unit: wordFor(1, unit) })}</span>
                              </span>
                              {doubt ? <span className="fw-bn-warn" role="status">{t('price.twoWays', doubt)}</span> : null}
                            </>
                          )}
                          <Free line={line} why={why} own={own} busy={model.busy} currency={facts.currency} onUnpaid={(next) => onUnpaid(line.id, next)} />
                        </span>
                      </td>
                      <td className="fw-bn-num" data-label={t('col.sum')}>
                        {why ? t('price.free.nothing') : own === null ? '–' : money(own, facts.currency, locale)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {facts.lines.length > 1 && !allFree ? (
              <div className="fw-bn-after">
                <b className="fw-bn-total">{sum}</b>
              </div>
            ) : null}
          </div>
          {from.size > 0 ? <p className="fw-bn-note">{t(`price.from.${from.size === 1 ? [...from][0] : 'MIXED'}`)}</p> : null}
          <p className="fw-bn-note">{oneDot(t(allFree ? 'price.what.FREE' : `price.what.${facts.why}`, { supplier: facts.supplier.name }))}</p>
          {/* Enter in a field presses. */}
          <button type="submit" hidden />
        </form>
      )}
    </WindowShell>
  )
}

/** Under the price: that nothing is paid for it, and the way back; and what a claim says of these goods. */
function Free({ line, why, own, busy, currency, onUnpaid }: { readonly line: PriceFacts['lines'][number]; readonly why: NoInvoice | undefined; readonly own: number | null; readonly busy: boolean; readonly currency: string; readonly onUnpaid: (why: NoInvoice | undefined) => void }) {
  const t = useBuyingWords()
  const locale = useLocale()
  const answers = line.replaces !== null && line.replaces.not === null
  const worth = why === 'REPLACEMENT' ? worthOf(line, currency) : null
  const press = (key: string, next: NoInvoice | undefined, params?: Record<string, string>) => (
    <Button key={key} size="sm" variant="link" inline disabled={busy} onClick={() => onUnpaid(next)}>
      {t(`price.free.${key}`, params)}
    </Button>
  )
  return (
    <>
      {worth === null ? null : <span className="fw-bn-hint">{t('price.free.worth', { sum: money(worth, currency, locale) })}</span>}
      {line.stands && !why ? <span className="fw-bn-hint">{line.stands === 'GIFT' ? t(own === null || own === 0 ? 'price.free.wasPresent' : 'price.free.staysAtNothing', { sum: money(own ?? 0, currency, locale) }) : t('price.free.stands')}</span> : null}
      {line.replaces?.not && !why ? <span className="fw-bn-hint">{t(`price.free.not.${line.replaces.not}`, { claim: line.replaces.claim.number, owed: counted(quantity(line.replaces.owed, locale), t(`uom.${line.replaces.owedUom}`)) })}</span> : null}
      <span className="fw-bn-free">
        {why ? press('priced', undefined) : line.stands ? null : press('itIsFree', 'GIFT')}
        {answers && why !== 'REPLACEMENT' && !line.stands ? press('itReplaces', 'REPLACEMENT', { claim: line.replaces!.claim.number }) : null}
      </span>
    </>
  )
}
