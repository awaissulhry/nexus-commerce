'use client'

import { lazy, Suspense, useState, type ReactNode } from 'react'
import { useOfficeSession } from '../../../../lib/session/context'

const NewBrand = lazy(() => import('./NewBrand').then((module) => ({ default: module.NewBrand })))

export interface NewCustomerDoor {
  /** Opens the window with this name in it; absent: this person may not add customers. */
  readonly open: ((name: string) => void) | undefined
  /** The window: put it once on the page that offers the door. */
  readonly window: ReactNode
  readonly isOpen: boolean
}

/**
 * The way on where a list of customers has nobody of the typed name: a new customer calls. The same window as "New customer" of the customers' list,
 * with the name typed already; the page goes on with who was made. Its server asks the same right again.
 */
export function useNewCustomer(onMade: (customer: { readonly id: string; readonly name: string }) => void): NewCustomerDoor {
  const may = useOfficeSession().permissions.includes('parties.manage')
  const [asked, setAsked] = useState<{ readonly name: string; readonly open: boolean } | null>(null)
  return {
    open: may ? (name) => setAsked({ name, open: true }) : undefined,
    isOpen: asked?.open === true,
    // Kept while its link is given to the first person; the window itself is closed by then.
    window: asked ? (
      <Suspense fallback={null}>
        <NewBrand open={asked.open} name={asked.name} onClose={() => setAsked((now) => (now ? { ...now, open: false } : now))} onMade={onMade} />
      </Suspense>
    ) : null,
  }
}
