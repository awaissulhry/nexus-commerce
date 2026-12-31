'use client'

import { useSyncExternalStore } from 'react'
import { PHONE_WAITS } from './page-waits'
import './stand-still.css'

const never = () => () => undefined

/** Stands in a table of the page the server made, and is gone the moment the page awakes, before that is painted: a phone draws its lists anew then. */
export function FirstDraw() {
  const fromServer = useSyncExternalStore(never, () => false, () => true)
  return fromServer ? <style>{PHONE_WAITS}</style> : null
}
