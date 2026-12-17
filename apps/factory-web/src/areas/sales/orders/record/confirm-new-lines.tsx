'use client'

export interface ConfirmNewLinesWindowProps {
  readonly orderId: string
  /** The new lines to confirm: one ("Confirm…") or all that wait ("Confirm all new lines…"). */
  readonly asks: readonly { readonly id: string }[]
  /** The window closes. `changed`: a line was confirmed or refused, so the order and its lines are read again. */
  readonly onDone: (changed: boolean) => void
}

/** The Confirm window of new lines a customer asked for after Confirm. Placeholder: its own part fills this file (feat/factory-lines-tabs-srv). */
export function ConfirmNewLinesWindow(_props: ConfirmNewLinesWindowProps): null {
  return null
}
