'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { PrefetchKind } from 'next/dist/client/components/router-reducer/router-reducer-types'
import { bringWordLists } from '../i18n/bring'
import { useLocale } from '../i18n/provider'

/** How long a page must stand before the next one is brought: what the person is reading comes first. */
export const QUIET_MS = 1500

/**
 * Brings the page a person most likely opens from here while they still read this one: its program and its words. A list names one of its records: the
 * program is the same for all of them, so the first click into any of them opens as fast as the second. Once per kind of page (`page`), never on a line
 * that saves data, and never before this page is quiet. Draws nothing.
 */
export function BringNext({ page, href, lists = [] }: { readonly page: string; /** One address of that kind; null: none on this list yet. */ readonly href: string | null; /** The word lists its first look draws, those this page has not. */ readonly lists?: readonly string[] }) {
  const router = useRouter()
  const locale = useLocale()
  const there = href !== null
  const names = lists.join(',')
  useEffect(() => {
    if (!there || !href || brought.has(`${page} ${locale}`)) return
    if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return
    const timer = setTimeout(() => {
      brought.add(`${page} ${locale}`)
      router.prefetch(href, { kind: PrefetchKind.FULL })
      if (names !== '') void bringWordLists(locale, names.split(',')).catch(() => undefined)
    }, QUIET_MS)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- any one address of the kind will do: another first row does not start the wait again
  }, [there, page, locale, names, router])
  return null
}
const brought = new Set<string>()
