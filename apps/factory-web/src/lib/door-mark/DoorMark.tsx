'use client'

import { useLayoutEffect, useSyncExternalStore } from 'react'

export type Door = 'office' | 'portal' | 'portal-signin' | 'floor'

/**
 * Marks the document with the door that is shown (`<html data-fw-door="office">`) and the reader's own colour (`data-fw-person="emerald"`), for rules that
 * must also reach a window or a menu drawn at the body, outside the frame.
 *
 * Never `:root:has(.fw-office)` for that: a rule that asks the top of the page what is inside makes the browser style the WHOLE page again each time a part
 * comes or goes. On the list of orders that was three quarters of the work when rows came (door-mark.vitest.test.ts refuses such a rule).
 *
 *   useDoorMark   in the view that draws the frame: marked before it is painted, wherever the view stands; gone with it.
 *   DoorMark      beside the view in the live app: the same mark in the page the server sends, so its first paint has the right colours.
 *
 * One frame at a time: the marks are not counted, so of two frames of one door that stand together, the first that goes takes the mark of the other.
 */
export function useDoorMark(door: Door, person: string | null = null): void {
  useLayoutEffect(() => {
    const { dataset } = document.documentElement
    dataset.fwDoor = door
    if (person) dataset.fwPerson = person
    return () => {
      if (dataset.fwDoor === door) delete dataset.fwDoor
      if (person && dataset.fwPerson === person) delete dataset.fwPerson
    }
  }, [door, person])
}

/** Stands BEFORE its frame. Only in the server's page and the first drawing over it; after that it is nothing. */
export function DoorMark({ door, person = null }: { readonly door: Door; readonly person?: string | null }) {
  const first = useSyncExternalStore(nothing, () => false, () => true)
  return first ? <script dangerouslySetInnerHTML={{ __html: markLine(door, person) }} /> : null
}
const nothing = () => () => undefined

/** Two words of this app, never a person's value. */
export const markLine = (door: Door, person: string | null): string => `(function(d){d.fwDoor=${JSON.stringify(door)};${person && /^[a-z]+$/.test(person) ? `d.fwPerson=${JSON.stringify(person)}` : ''}})(document.documentElement.dataset)`
