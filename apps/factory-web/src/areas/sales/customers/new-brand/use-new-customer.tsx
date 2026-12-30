'use client'

import { Suspense, useState, type ReactNode } from 'react'
import { laterWindows } from '../../../../lib/ahead/later-windows'
import { useOfficeSession } from '../../../../lib/session/context'

const { Part: NewBrand } = laterWindows(() => import('./NewBrand').then((module) => module.NewBrand), ({ open }) => open, ({ onClose }) => onClose())

export interface NewCustomerDoor {
  /** Opens the window with this name in it; absent: this person may not add customers. */
  readonly open: ((name: string) => void) | undefined
  /** The window: put it once on the page that offers the door. */
  readonly window: ReactNode
  /** Its window stands, or the link of its first person, which is shown this one time: nothing may lie over them. */
  readonly isBusy: boolean
}

/** Where the way of a new customer stands: its window is open; made, and its link is given; over (made or left), its Undo may still come. */
export type NewCustomerStage = 'WINDOW' | 'LINK' | 'OVER'
/** What happens: the window closes (left, or because the customer is made), then the word that something was made, then the page goes on. */
export const nextStage = (now: NewCustomerStage, what: 'CLOSED' | 'MADE' | 'GOES_ON'): NewCustomerStage => (what === 'MADE' && now !== 'OVER' ? 'LINK' : what === 'CLOSED' && now === 'LINK' ? 'LINK' : what === 'CLOSED' ? 'OVER' : what === 'GOES_ON' ? 'OVER' : now)

/**
 * The way on where a list of customers has nobody of the typed name: a new customer calls. The same window as "New customer" of the customers' list,
 * with the name typed already, for the company the order is of; the page goes on with who was made, and lets go of one that is taken back. Its server
 * asks the same right again.
 */
export function useNewCustomer(companyId: string | null, on: { readonly made: (customer: { readonly id: string; readonly name: string }) => void; readonly takenBack: (customerId: string) => void }): NewCustomerDoor {
  const may = useOfficeSession().permissions.includes('parties.manage')
  const [asked, setAsked] = useState<{ readonly name: string; readonly stage: NewCustomerStage } | null>(null)
  const goes = (what: Parameters<typeof nextStage>[1]) => setAsked((now) => (now ? { ...now, stage: nextStage(now.stage, what) } : now))
  return {
    open: may ? (name) => setAsked({ name, stage: 'WINDOW' }) : undefined,
    isBusy: asked !== null && asked.stage !== 'OVER',
    // Kept on the page after it is over: its Undo asks the person's code here.
    window: asked ? (
      <Suspense fallback={null}>
        <NewBrand
          open={asked.stage === 'WINDOW'}
          name={asked.name}
          companyId={companyId}
          onClose={() => goes('CLOSED')}
          onStarted={() => goes('MADE')}
          onMade={(customer) => {
            goes('GOES_ON')
            on.made(customer)
          }}
          onTakenBack={on.takenBack}
        />
      </Suspense>
    ) : null,
  }
}
