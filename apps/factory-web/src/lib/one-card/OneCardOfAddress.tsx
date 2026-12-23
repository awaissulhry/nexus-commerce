'use client'

import type { ReactNode } from 'react'
import { useSearchParams } from 'next/navigation'
import { ShowOneCard } from './OneCard'

/** A settings page that shows one of its cards when its address asks for it (`?card=privacy`): a door from another page ends at the switch itself. */
export function OneCardOfAddress({ cards, children }: { /** The cards an address may ask for. */ readonly cards: readonly string[]; readonly children: ReactNode }) {
  const card = useSearchParams()?.get('card') ?? null
  return card !== null && cards.includes(card) ? <ShowOneCard card={card}>{children}</ShowOneCard> : <>{children}</>
}
