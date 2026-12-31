'use client'

import { useEffect, useState, type ReactNode } from 'react'
import './stand-still.css'

/**
 * "I am still read for the first time": in a part of a box `fw-stand-still`, or in its place while there is no part yet. What stands below it comes
 * when it is gone (stand-still.css says why). `page`: what comes changes the head of the page or moves all of it; only for a part that is there from the
 * moment the page opens, never for one that comes with a press.
 */
export const FirstRead = ({ page = false }: { readonly page?: boolean }) => <span hidden className={page ? 'fw-first-page' : 'fw-first-read'} />

/** True until `reading` is over for the first time: a page that reads again later keeps what it shows. */
export function useFirstReads(reading: boolean): boolean {
  const [stands, setStands] = useState(false)
  useEffect(() => {
    if (!reading) setStands(true)
  }, [reading])
  return reading && !stands
}

/** Its children come together, the moment the first reading is over. It takes no box of its own. */
export function StandStill({ reading, children }: { readonly reading: boolean; readonly children: ReactNode }) {
  const first = useFirstReads(reading)
  return (
    <div className="fw-stand-still fw-still-group">
      {first ? <FirstRead /> : null}
      {children}
    </div>
  )
}
