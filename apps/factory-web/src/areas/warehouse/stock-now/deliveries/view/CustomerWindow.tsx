'use client'

import { Check, Shirt } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Checkbox, Input, Select, Skeleton } from '@nexus/ui/primitives'
import { useLocale } from '../../../../../lib/i18n/provider'
import { WindowShell } from '../../../../../lib/window-shell/view/WindowShell'
import { quantity } from '../../../../_shared/buying/model'
import type { CustomerFacts } from '../api'
import { comesAsLot, comesOver } from '../model'
import { useStockWords } from '../../words'
import { Doubt } from '../../../../../lib/doubt/Doubt'
import { counted } from '@nexus/factory-domain/product/units/words'

export interface CustomerState {
  readonly orderId: string
  readonly facts: CustomerFacts | null
  readonly readFailed: boolean
  readonly came: readonly string[]
  /** Ticked: nothing more comes. */
  readonly thatIsAll: boolean
  readonly placeId: string
  readonly paper: string
  readonly busy: boolean
  readonly problem: string | null
}

/** "It came…" of a customer's own material: the same window, without a supplier to write to; it stays theirs and is kept for their order. */
export function CustomerWindow({ state, held, short, asked, onCame, onNext, onPress, onRetry, onClose }: { readonly state: CustomerState; readonly held: string | null; /** Less than was due is typed. */ readonly short: boolean; /** Nothing of these came at all. */ readonly asked: readonly string[]; readonly onCame: (index: number, value: string) => void; readonly onNext: (next: { readonly placeId?: string; readonly paper?: string; readonly thatIsAll?: boolean }) => void; readonly onPress: () => void; readonly onRetry: () => void; readonly onClose: () => void }) {
  const t = useStockWords()
  const locale = useLocale()
  const { facts } = state
  return (
    <WindowShell
      open
      onClose={onClose}
      width={760}
      icon={Shirt}
      tone="violet"
      title={facts ? t('came.title', { supplier: facts.customer.name }) : t('came.titleReading')}
      subtitle={facts ? t('deliveries.forOrder', { number: facts.order.number }) : undefined}
      closeHeld={state.busy ? t('busy') : null}
      act={{ words: t(short && state.thatIsAll && state.came.every((entry) => entry.trim() === '' || entry.trim() === '0') ? 'customer.sayAll' : 'came.press'), icon: <Check size={14} aria-hidden />, onAct: onPress, held, busy: state.busy }}
    >
      {state.readFailed ? (
        <Banner
          tone="danger"
          title={t('came.readFailed')}
          action={
            <Button size="sm" onClick={onRetry}>
              {t('again')}
            </Button>
          }
        />
      ) : facts === null ? (
        <Skeleton height={64} />
      ) : (
        <div className="fw-bn-stack">
          {state.problem ? <Banner tone="danger" title={state.problem} /> : null}
          <p className="fw-bn-hint">{t('customer.hint', { customer: facts.customer.name })}</p>
          <div className="fw-bn-box">
            <table className="fw-bn-table fw-bn-lines">
              <thead>
                <tr>
                  <th scope="col">{t('came.col.what')}</th>
                  <th scope="col" className="fw-bn-num">
                    {t('came.col.due')}
                  </th>
                  <th scope="col" className="fw-bn-num">
                    {t('came.col.came')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {facts.lines.map((line, index) => {
                  const thing = [line.item.name, line.colour?.name].filter(Boolean).join(', ')
                  return (
                    <tr key={`${line.item.id}-${line.colour?.id ?? ''}-${line.uom}`}>
                      <td>
                        <b>{thing}</b>
                        {comesAsLot(line.item.tracking) ? null : <span className="fw-bn-hint">{t('customer.noLot')}</span>}
                      </td>
                      <td className="fw-bn-num" data-label={t('came.col.due')}>
                        {counted(quantity(line.open, locale), t(`uom.${line.uom}`))}
                      </td>
                      <td className="fw-bn-num" data-label={t('came.col.came')}>
                        <Input size="sm" inputMode="decimal" className="fw-sn-number" disabled={!comesAsLot(line.item.tracking)} aria-label={t('came.howManyOf', { thing })} value={state.came[index] ?? ''} onChange={(event) => onCame(index, event.target.value)} />
                        <Doubt text={state.came[index] ?? ''} />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {short ? <Checkbox checked={state.thatIsAll} onChange={(event) => onNext({ thatIsAll: event.target.checked })} label={t('customer.thatIsAll')} /> : null}
          {short && state.thatIsAll && asked.length > 0 ? <p className="fw-bn-hint">{t('customer.stillAsked', { things: asked.join('; ') })}</p> : null}
          {comesOver(facts.lines, state.came) ? <p className="fw-bn-hint">{t('customer.over', { customer: facts.customer.name })}</p> : null}
          <div className="fw-bn-two">
            <Field label={t('customer.place')}>
              <Select value={state.placeId} onChange={(event) => onNext({ placeId: event.target.value })}>
                {facts.places.map((place) => (
                  <option key={place.id} value={place.id}>
                    {place.code} · {place.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('came.paper')}>
              <Input value={state.paper} maxLength={60} onChange={(event) => onNext({ paper: event.target.value })} />
            </Field>
          </div>
        </div>
      )}
    </WindowShell>
  )
}
