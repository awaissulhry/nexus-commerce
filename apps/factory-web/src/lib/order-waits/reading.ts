'use client'

import { createContext, useContext } from 'react'

/** The question a press is about to open: by its own id, and by what it is on an order's page (a page shows the button before it knows the id). */
export interface ReadingAsk {
  readonly id: string
  readonly what: 'design' | 'accept'
}

/**
 * The question that a press is still reading; null: none. The page that reads it says so here, and every button that opens the same question says
 * "Reading…" meanwhile (./view/AskDoorButton.tsx), wherever it stands: on the page, on a card, in a window.
 */
const Reading = createContext<ReadingAsk | null>(null)
export const ReadingAskProvider = Reading.Provider

export const isReading = (reading: ReadingAsk | null, ask: { readonly id?: string | null | undefined; readonly what?: ReadingAsk['what'] | undefined }): boolean =>
  reading !== null && (ask.id === reading.id || (ask.what !== undefined && ask.what === reading.what))

export const useReading = (ask: { readonly id?: string | null | undefined; readonly what?: ReadingAsk['what'] | undefined }): boolean => isReading(useContext(Reading), ask)
export const useReadingAsk = (): ReadingAsk | null => useContext(Reading)
