'use client'

import { StoreImage } from '../../../../lib/store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import { Image as ImageIcon, Layers, Package, UserCheck } from 'lucide-react'
import { Banner, EmptyState } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { departmentOfAnswer } from '../../../../lib/department/model'
import { DeptChip } from '../../../../lib/department/view/DeptChip'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { basketNameOf } from '../../../../lib/production/basket-name'
import { HAND_ACTS_NS } from '../../../../lib/team-hand/words'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import type { OfficeHandBasket } from '../api'
import { HAND_NS, type GiveOrderRow, type HandChip } from '../model'
import { PersonChips } from './PersonChips'
import '../hand.css'

/**
 * S5 N25 — what the person window's "Give to another…", "A basket…" and "A whole order…" ask: one list, one press gives it. It stands in
 * the person window's place (never a window over it); Back brings that window back. Draws one model; sends nothing.
 */
export type PickModel = { readonly busy: boolean; readonly problem: string | null } & (
  | { readonly kind: 'person'; readonly code: string; readonly people: readonly HandChip[] }
  | { readonly kind: 'basket' | 'order'; readonly name: string; readonly orders: readonly GiveOrderRow[] }
)
export interface PickActions {
  readonly onClose: () => void
  readonly onPerson: (person: HandChip) => void
  readonly onBasket: (basket: OfficeHandBasket) => void
  readonly onOrder: (order: GiveOrderRow) => void
}

export function PickWindow({ open, model, actions }: { readonly open: boolean; readonly model: PickModel; readonly actions: PickActions }) {
  const t = useT(HAND_NS)
  const th = useT(HAND_ACTS_NS)
  const locale = useLocale()
  const wait = model.busy ? th('act.busy') : null
  const title = model.kind === 'person' ? t('pick.person', { code: basketNameOf(model.code) }) : t(`pick.${model.kind}`, { name: model.name })
  return (
    <WindowShell open={open} onClose={actions.onClose} icon={model.kind === 'person' ? UserCheck : model.kind === 'basket' ? Package : Layers} tone="violet" title={title} closeHeld={wait} leave={t('pick.back')}>
      {model.problem ? <Banner tone="danger" title={model.problem} /> : null}
      {model.kind === 'person' ? (
        model.people.some((person) => person.state !== 'HAS') ? <PersonChips people={model.people} label={title} held={wait} onGive={actions.onPerson} /> : <EmptyState title={t('pick.nobody')} />
      ) : model.orders.length === 0 ? (
        <EmptyState title={t('pick.noBasket')} />
      ) : (
        model.orders.map((order) => (
          <section key={order.salesOrderId} className="fw-handw-field" aria-label={order.number}>
            {model.kind === 'order' ? (
              <Button className="fw-handw-pick" heldReason={wait} onClick={() => actions.onOrder(order)}>
                <span className="fw-handw-pic" aria-hidden>
                  {order.picture ? <StoreImage src={order.picture} alt="" /> : <ImageIcon size={16} />}
                </span>
                <span className="fw-handw-row-t">
                  <bdi className="fw-handw-code">{order.number}</bdi>
                  {order.words ? <span className="fw-handw-sub">{order.words}</span> : null}
                </span>
                <span className="fw-handw-sub">{t('pick.baskets', { count: order.baskets.length })}</span>
              </Button>
            ) : (
              <>
                <h3 className="fw-handw-h is-name">{[order.number, order.words].filter(Boolean).join(' · ')}</h3>
                {order.baskets.map((basket) => (
                  <Button key={basket.bundleId} className="fw-handw-pick" heldReason={wait} onClick={() => actions.onBasket(basket)}>
                    <span className="fw-handw-row-t">
                      <bdi className="fw-handw-code">{basketNameOf(basket.code)}</bdi>
                      <span className="fw-handw-sub">{[basket.label, basket.givenTo ? t('pick.has', { name: basket.givenTo.name }) : null].filter(Boolean).join(' · ')}</span>
                    </span>
                    {basket.step.department ? <DeptChip dept={departmentOfAnswer(basket.step.department, locale)} /> : null}
                  </Button>
                ))}
              </>
            )}
          </section>
        ))
      )}
    </WindowShell>
  )
}
