'use client'

import Link from 'next/link'
import { ExternalLink } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useFlowWords } from '../../record/flow-words'
import type { Ahead } from '../look-api'

/**
 * What stands in the way of the order, ALL of it at once: first what stops this Confirm, then what would stop the Print later, then what stops
 * nothing and would be made wrong. Each names its
 * record and opens the place where it is solved in a new tab, so nothing typed here is lost; back on this tab it is asked again.
 */
export function AheadList({ ahead, prefix, offer = false }: { readonly ahead: readonly Ahead[]; readonly prefix: string; /** The window makes an offer, not the order. */ readonly offer?: boolean }) {
  const f = useFlowWords()
  if (ahead.length === 0) return null
  const part = (stops: Ahead['stops'], tone: 'danger' | 'warning') => {
    const rows = ahead.filter((entry) => entry.stops === stops)
    return rows.length > 0 ? (
      <Banner tone={tone} title={f((offer ? OFFER_TITLES : TITLES)[stops], { count: rows.length })}>
        <ul className="fw-ahead">
          {rows.map((entry) => (
            <li key={`${entry.code}:${entry.on?.id ?? entry.words}`}>
              <span className="fw-ahead-said">
                <strong>{entry.code === 'OTHER' ? entry.words : f(`ahead.${entry.code}`, { label: entry.on?.label ?? '', ...entry.leather })}</strong>
                <small>{f(`ahead.who.${entry.code}`, { ...entry.leather })}</small>
              </span>
              {entry.on ? (
                <Button size="sm" variant="secondary" asChild>
                  <Link href={hrefOf(prefix, entry.on, entry.code)} target="_blank" rel="noopener noreferrer">
                    <ExternalLink size={14} aria-hidden /> {f(`ahead.open.${entry.code}`)}
                  </Link>
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </Banner>
    ) : null
  }
  return (
    <>
      {part('CONFIRM', 'danger')}
      {part('PRINT', 'warning')}
      {part('NOTHING', 'warning')}
    </>
  )
}

const TITLES = { CONFIRM: 'ahead.confirm', PRINT: 'ahead.print', NOTHING: 'ahead.nothing' } as const
/** The same where the window makes an offer: nothing is confirmed there. */
const OFFER_TITLES = { CONFIRM: 'ahead.offerHeld', PRINT: 'ahead.offerPrint', NOTHING: 'ahead.offerNothing' } as const

/** The place where it is solved: the customer's addresses, the certificates or the materials of the product. */
export const hrefOf = (prefix: string, on: NonNullable<Ahead['on']>, code: Ahead['code']): string =>
  on.type === 'Party' ? `${prefix}/sales/customers/${encodeURIComponent(on.id)}?tab=people` : code === 'CERTIFICATE' || code === 'PROTECTION' ? `${prefix}/products/styles/${encodeURIComponent(on.id)}?tab=${code === 'PROTECTION' ? 'overview' : 'compliance'}` : code === 'LEATHER' ? `${prefix}/products/styles/${encodeURIComponent(on.id)}?tab=bom` : `${prefix}/products/styles/${encodeURIComponent(on.id)}`
