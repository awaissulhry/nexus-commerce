'use client'

import { createContext } from 'react'

/** Whether the words of the page's own programs are here already, waited for by a part around this one (record-panels/i18n.tsx `WithMessages`). */
export const WordsAround = createContext(false)
