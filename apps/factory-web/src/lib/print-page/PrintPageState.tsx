'use client'

import NextLink from 'next/link'
import { usePathname } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { Card, EmptyState } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../i18n/provider'
import { companyPrefix, splitOfficePath } from '../session/session'
import { WithMessages } from '../../record-panels/i18n'

/**
 * gh-b-23 (glitch hunt 2026-12-07, S2 visual review VS9 + VS12): the two states a print page shows INSTEAD of its paper. A print
 * page is the DS PrintView (or a window page's own sheet): its strip holds Print and its head says "Printed by … on …" and the
 * filters. Drawn around a refusal or around nothing at all, they read as a paper that can be printed ("Printed by Sam Sales", a
 * Print button) or as a failure ("Couldn't read the receipt. Not found…" with a Try again). These states draw no Print, no
 * "Printed by", no filters and no Try again — only what is true and what to do:
 *  - `PrintRefused` (VS9): the person's role does not show this paper — "You cannot see this paper" (or the page's own title and
 *    words), the way back;
 *  - `PrintNothingChosen` (VS12): the page was opened with no record named — "Nothing chosen to print", open it from its list, and
 *    the way back to that list.
 * Every word from the `print-page` catalogue unless the page gives its own. DS Card, EmptyState and Button (a real link) only.
 */
export interface PrintBack {
  /** The list or page this paper is printed from (a real address). */
  href: string
  /** Its words ("Back to the compliance reports"); default "Back to the list". */
  label?: string
}

/**
 * A company-free office address ('/plant/risk') as this page's company's ('/w/<company>/plant/risk'), read from the page's own
 * address (a view names the list it is printed from without knowing the company). Outside `/w/<company>`: the address alone.
 */
export function useOfficeHref(): (address: string) => string {
  const company = splitOfficePath(usePathname() ?? '').company
  return (address) => (company ? `${companyPrefix(company)}${address}` : address)
}

export function PrintRefused({ title, body, back }: { title?: string | null; body?: string | null; back?: PrintBack | null }) {
  return (
    <WithMessages namespaces={['print-page']}>
      <PrintState kind="refused" title={title ?? null} body={body ?? null} back={back ?? null} />
    </WithMessages>
  )
}

export function PrintNothingChosen({ title, body, back }: { title?: string | null; body?: string | null; back?: PrintBack | null }) {
  return (
    <WithMessages namespaces={['print-page']}>
      <PrintState kind="none" title={title ?? null} body={body ?? null} back={back ?? null} />
    </WithMessages>
  )
}

function PrintState({ kind, title, body, back }: { kind: 'refused' | 'none'; title: string | null; body: string | null; back: PrintBack | null }) {
  const t = useT('print-page')
  return (
    <Card padded className={`fw-print-state fw-print-${kind}`}>
      <EmptyState
        title={title ?? t(`${kind}.title`)}
        description={body ?? t(`${kind}.body`)}
        action={
          back ? (
            <Button size="sm" asChild>
              <NextLink href={back.href}>
                <ArrowLeft size={14} aria-hidden /> {back.label ?? t('back')}
              </NextLink>
            </Button>
          ) : undefined
        }
      />
    </Card>
  )
}
