'use client'

import { createContext, useContext, type ReactNode } from 'react'

/**
 * Can mail go from here now, and from which address? The office's frame reads it once for every page (GET /shell/notices) and gives it
 * to every window that sends (view/MailNowLine): said before the press, so nothing ever says "sent" where no mail can go. Null: not known
 * yet, or outside the office; then nothing is said.
 */
export interface MailNow {
  readonly ready: boolean
  readonly from: string | null
  readonly ownMailbox: boolean
  readonly because: 'NOT_CONNECTED' | 'PAUSED' | 'STOPPED' | 'NO_ANSWER' | null
  readonly canConnect: boolean
  /** May this person send mail in the name of the company they work in now? */
  readonly mayWrite: boolean
  /** Where a mailbox is connected (`/w/<company>/admin/connections`). */
  readonly href: string
}

const Context = createContext<MailNow | null>(null)
export const MailNowProvider = ({ value, children }: { readonly value: MailNow | null; readonly children: ReactNode }) => <Context.Provider value={value}>{children}</Context.Provider>
export const useMailNow = (): MailNow | null => useContext(Context)
