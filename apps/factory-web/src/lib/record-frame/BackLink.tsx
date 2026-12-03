'use client'

import Link from 'next/link'
import type { BackPlace } from './back'
import { useBackWords } from './back-words'
import { useBackPlace } from './use-back'

/**
 * owr-b-56 (FINISH row 1; P nav.js:3-6 + ui.js:306-311; the Owner's round 15: "go back from anywhere") — a record band's Back that goes
 * to the page the person came from, with its tab (this tab's own history, use-back.ts → back.ts), and says where. Nothing before (a
 * link from outside, a new tab): the band's own place, as before (`fallback`).
 */
export interface RecordBackLinkProps {
  /** The office prefix (`/w/<company>`): a page before it outside this office is never a step back. */
  readonly prefix: string
  /** This record's address: its path, and the query that names it when it is a query on a shared page (back.ts `here`). */
  readonly here: string
  /** Where Back goes, and its word, when nothing before is known (the band's place until now). */
  readonly fallback: { readonly href: string; readonly word: string }
  /** The record's customer: a step back to ITS page says its name. */
  readonly customer?: { readonly id: string; readonly name: string } | null
  /** A place the page itself can name (the person's unit: "Sewing line 1"); null: the place's word. */
  readonly nameOf?: (place: BackPlace) => string | null
}

export function RecordBackLink({ prefix, here, fallback, customer = null, nameOf }: RecordBackLinkProps) {
  const place = useBackPlace({ prefix, here, customer })
  const words = useBackWords()
  return <Link href={place?.href ?? fallback.href}>{(place && nameOf?.(place)) || words(place, fallback.word)}</Link>
}
