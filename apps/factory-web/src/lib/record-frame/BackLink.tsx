'use client'

import Link from 'next/link'
import { cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { cameFromBack, type BackPlace } from './back'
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

/** The office prefix of an office address (`/w/<company>`), else ''. */
const officePrefixOf = (pathname: string): string => /^\/w\/[^/]+/.exec(pathname)?.[0] ?? ''

/**
 * owr-b-58 (FINISH row 1, part 3) — the office record frame's Back: a page that gives a plain `<Link href={list}>word</Link>` gets
 * Back to where the person came from, as RecordBackLink gives it (back.ts `cameFromBack`): ONE rule for every record page with an
 * address of its own, without a change in the page. A page that draws RecordBackLink (or anything else) keeps its own.
 */
export function useCameFromBack(back: ReactElement, pathname: string): ReactElement {
  const own = isValidElement(back) && back.type === Link ? (back.props as { readonly href?: unknown; readonly children?: ReactNode }) : null
  const prefix = officePrefixOf(pathname)
  const place = useBackPlace({ prefix, here: pathname })
  const words = useBackWords()
  if (!own || typeof own.href !== 'string' || prefix === '') return back
  const to = cameFromBack(own.href, pathname, place)
  if (!to || !place) return back
  return to.ownWord ? cloneElement(back as ReactElement<{ href: string }>, { href: to.href }) : cloneElement(back as ReactElement<{ href: string }>, { href: to.href }, words(place, ''))
}
