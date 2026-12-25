'use client'

/**
 * A page of Content for a person without its right: the same words with a lock as Fulfillment (`fulfillment/_ui/ReadError`), and
 * nothing is asked. Before, the page showed its buttons, "Reading…" for ever and "Could not be read. Try again" (25 December 2026).
 */
import type { ReactNode } from 'react'
import { useAuth } from '@/lib/auth/AuthProvider'
import { AreaPage } from '../../../fulfillment/_area/AreaShell'
import { ReadError } from '../../../fulfillment/_ui/ReadError'

const nothing = () => undefined

/** `thing` with its article: "the library". `right`: the one that the server asks for the read of the page. */
export function MayOpen({ right, title, thing, children }: { right: string; title: string; thing: string; children: ReactNode }) {
  const { status, has } = useAuth()
  if (status === 'authed' && !has(right)) return <AreaPage title={title} kind="sheet"><ReadError thing={thing} error="Access denied" shown={false} onRetry={nothing} /></AreaPage>
  return <>{children}</>
}
