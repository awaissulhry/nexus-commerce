'use client'

import type { ReactNode } from 'react'
import { WithMessages } from '../../../record-panels/i18n'

/**
 * The record thread's own catalogues (`messages/<locale>/record-thread*.json`), added to the page's in the page's language:
 * the office layouts load `shell` only, and the same parts draw in the design index (which has every catalogue).
 */
export const THREAD_NAMESPACES = ['record-thread', 'record-thread-feed', 'record-thread-card', 'record-thread-composer', 'record-thread-attach', 'record-thread-send', 'record-thread-mail', /* B-CP-014: the priced lock's words */ 'record-files', /* tw- W2.3: the composer's "+ › Saved replies" */ 'record-thread-helpers', /* tw- W2.4: status words in step pills */ 'search', /* the designer's wall: what goes through the office, on the messages and over the box */ 'designer-contact'] as const

export function ThreadMessages({ namespaces = THREAD_NAMESPACES, children }: { /** A face with words of its own names them all. */ namespaces?: readonly string[]; children?: ReactNode }) {
  return <WithMessages namespaces={namespaces}>{children}</WithMessages>
}
