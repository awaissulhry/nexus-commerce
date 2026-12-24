'use client'

import { createContext, useContext } from 'react'

/**
 * The strip right under the top bar, above the page, in the office and in a window page: what must be seen on every page and moves with none. It is empty and
 * takes no room until something is drawn into it through a portal (areas/production/calls/alarm: a person is hurt and nobody came).
 */
export const TopLinesContext = createContext<HTMLElement | null>(null)

/** The strip of the shell around the page; null: outside the shell, or before it is drawn. */
export const useTopLines = (): HTMLElement | null => useContext(TopLinesContext)
