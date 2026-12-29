/** Who wants to know that the router asks for a page (lib/going): each gets the request's answer as it comes. The guard (./guard.ts) is the one that says it. */
type Hearer = (address: string, answer: Promise<unknown>) => void
const hearers = new Set<Hearer>()

export function onNavigation(hear: Hearer): () => void {
  hearers.add(hear)
  return () => hearers.delete(hear)
}

const endings = new Set<() => void>()

/** The page that was on its way does not come: the app took the move back (floor/moves.ts). */
export function onTakenBack(hear: () => void): () => void {
  endings.add(hear)
  return () => endings.delete(hear)
}

export function sayTakenBack(): void {
  for (const hear of endings) hear()
}

/** `address`: the page's path and terms. */
export function sayNavigation(address: string, answer: Promise<unknown>): void {
  for (const hear of hearers) hear(address, answer)
}
