/**
 * The message "SO-0108 is cancelled · Undo" that stands at the foot of the page, by its act. The same act can be taken back another way while it
 * stands ("Take back…", "Take the no back"): the message is not true any more then, so whoever takes the act back ends it here. Plain module
 * state, no React: the message outlives the page that said it.
 */
export type StandingAct = 'CONFIRM' | 'PRINT' | 'CANCEL' | 'CLOSE' | 'REFUSE' | 'DESIGN_BACK'

const standing = new Map<string, { readonly end: () => void }>()
const keyOf = (act: StandingAct, orderId: string) => `${act}:${orderId}`

/** A new message of the same act on the same order takes the place of the one before. */
export function messageStands(act: StandingAct, orderId: string, message: { readonly end: () => void }): void {
  endMessage(act, orderId)
  standing.set(keyOf(act, orderId), message)
}

export function endMessage(act: StandingAct, orderId: string): void {
  const key = keyOf(act, orderId)
  const message = standing.get(key)
  standing.delete(key)
  message?.end()
}
