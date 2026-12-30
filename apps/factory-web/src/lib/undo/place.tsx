'use client'

import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react'
import { ToastProvider, useToast } from '@nexus/ui/components'
import { pageLanguage } from '../api/shape-sentence'
import { onArrived } from '../api/ask-done'
import { onSamePress } from '../api/same-press'
import { onFileRefused } from '../file-refused/refused'
import { useSaidAbove } from '../into-sight/said-above'
import { formatTime } from '../i18n/format'
import { useLocale } from '../i18n/provider'
import { doneAtFoot } from './done-at-foot'
import { keepClear } from './foot'
import { watchReach } from './reach'
import { ArrivedBar } from './view/ArrivedBar'
import { useUndoWords } from './words'

/**
 * Where the short messages at the foot of the page stand: ONE place for each shell. Two places draw at the same spot, one over the other, and
 * a message with a button under another cannot be pressed.
 *
 *   ToastPlace   in a shell, inside its own ToastProvider: says that a place stands above, and how a record is opened from here. It keeps the
 *                messages clear of the bars, the open chat and a window's buttons (./foot.ts), and says when a file that was sent cannot be opened, and
 *                when a press counted as the one before it, whose answer was lost (lib/api/same-press.ts), or arrived though its answer was lost (lib/api/ask-done.ts)
 *   OwnToasts    around a page or part that is also drawn with no shell (the design pages, a test): mounts a place only when none stands above
 */
export interface ToastPlaceValue {
  /** The address of a record from a message ("Shipment SH-12 left"); null: this reader has no page for it. */
  readonly hrefOf: ((record: { readonly type: string; readonly id: string; readonly label: string }) => string | null) | null
}

/** Two sentences are read in this time. */
const READ_MS = 12_000
/** Two sentences and a button. */
const PRESS_MS = 30_000

const Place = createContext<ToastPlaceValue | null>(null)

export function ToastPlace({ hrefOf, byLink = false, children }: { readonly hrefOf: ToastPlaceValue['hrefOf']; /** The page was opened with a one-off link. */ readonly byLink?: boolean; readonly children?: ReactNode }) {
  const value = useMemo<ToastPlaceValue>(() => ({ hrefOf }), [hrefOf])
  useEffect(() => keepClear(), [])
  useSaidAbove()
  useEffect(() => watchReach(), [])
  useEffect(() => doneAtFoot(), [])
  const { toast } = useToast()
  useEffect(() => onFileRefused((words) => toast(words[pageLanguage()], 'danger', { duration: READ_MS })), [toast])
  const locale = useLocale()
  const t = useUndoWords()
  useEffect(
    () =>
      onArrived((words) =>
        // The word that opens a link is gone from the address: opened again, the page would say that the link is missing. So the link they were given is named, and there is no button.
        byLink
          ? toast(t('arrivedByLink'), 'info', { duration: PRESS_MS })
          : toast(<ArrivedBar words={words[pageLanguage()]} act={t('openAgain')} />, 'info', { duration: PRESS_MS }),
      ),
    [toast, t, byLink],
  )
  useEffect(() => onSamePress((since) => toast(t('samePress', { time: formatTime(since, { locale }) }), 'info', { duration: READ_MS })), [toast, t, locale])
  return <Place.Provider value={value}>{children}</Place.Provider>
}

const NOWHERE: ToastPlaceValue = Object.freeze({ hrefOf: null })
export const useToastPlace = (): ToastPlaceValue => useContext(Place) ?? NOWHERE

export function OwnToasts({ byLink = false, children }: { readonly byLink?: boolean; readonly children?: ReactNode }) {
  const above = useContext(Place)
  if (above) return <>{children}</>
  return (
    <ToastProvider>
      <ToastPlace hrefOf={null} byLink={byLink}>
        {children}
      </ToastPlace>
    </ToastProvider>
  )
}
