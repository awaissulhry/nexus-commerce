'use client'

import { createContext, useState, type ReactNode } from 'react'
import { asBoardCard, BasketWindowHost } from '../../../../../production/baskets/BasketWindowHost' // owr-ord-fin1: the board's basket window
import type { OrderRecordActions, OrderRecordModel } from '../../record-model'

/**
 * owr-a-f8b (row 26; P rec.js:443 "Open the problem" opens `basket|<id>`, :450-453 a Baskets row opens the same) — the Production tab's ONE
 * basket window: Production now's "Open the problem", a Baskets row and a basket of Problems & holds open it here (moved up from Work
 * orders, owr-ord-fin1). The window is the Baskets board's own (Move it to, Give it to, Problem solved, Print its card and pages again…),
 * one basket at a time; after a change the page reads its baskets again. Outside the tab (no provider) opening does nothing.
 */
export const BasketWindowContext = createContext<(bundleId: string) => void>(() => undefined)

export function BasketWindowProvider({ model, actions, children }: { readonly model: OrderRecordModel; readonly actions?: OrderRecordActions; readonly children: ReactNode }) {
  const [basket, setBasket] = useState<string | null>(null) // the basket whose window is open (its bundle)
  const openCard = basket ? asBoardCard(model.flow?.baskets?.find((entry) => entry.card.bundleId === basket)?.card) : null
  return (
    <BasketWindowContext.Provider value={setBasket}>
      {children}
      {openCard ? <BasketWindowHost key={openCard.bundleId} card={openCard} people={model.flow?.basketPeople ?? []} prefix={model.prefix} onClose={() => setBasket(null)} onChanged={() => actions?.flow?.onBaskets?.()} /> : null}
    </BasketWindowContext.Provider>
  )
}
