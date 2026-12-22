/**
 * An order was taken back a step in this tab. The Undo stands at the foot of the screen while its page may be another one by now: a Confirm made on
 * the draft opens the order's own page, and that page must not go on saying "Confirmed". Whoever shows the order hears it here and reads again.
 * Plain module state, no React; a listener that throws never stops the others.
 */
const listeners = new Set<(orderId: string) => void>()

export function orderUndone(orderId: string): void {
  for (const listener of [...listeners]) {
    try {
      listener(orderId)
    } catch {
      // One page's failure is its own.
    }
  }
}

export function onOrderUndone(listener: (orderId: string) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
