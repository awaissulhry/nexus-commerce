'use client'

import { createContext, useContext, type ReactNode } from 'react'

/**
 * A settings page in a window that shows ONE of its cards. The page stays the page: its container reads, saves, asks the code and says what
 * went wrong as it does today; its view only marks what is a card (`RuleCard`) and what belongs to the page alone (`PageOnly`: the head,
 * the tabs, the cards of other questions). Without `ShowOneCard` around it, both draw their children and nothing else.
 */
const OneCard = createContext<string | null>(null)

export function ShowOneCard({ card, children }: { card: string; children: ReactNode }) {
  return <OneCard.Provider value={card}>{children}</OneCard.Provider>
}

/** The card shown alone, or null on the page itself. */
export const useOneCard = (): string | null => useContext(OneCard)

export function RuleCard({ id, children }: { id: string; children: ReactNode }) {
  const only = useOneCard()
  return only === null || only === id ? <>{children}</> : null
}

export function PageOnly({ children }: { children: ReactNode }) {
  return useOneCard() === null ? <>{children}</> : null
}
