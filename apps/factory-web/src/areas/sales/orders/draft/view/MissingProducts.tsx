'use client'

import Link from 'next/link'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import type { MissingProduct } from '../../../../../lib/order-draft/schema'
import { useFlowWords } from '../../record/flow-words'
import { missingDoorOf } from '../missing'
import './missing-products.css'

/**
 * Above the lines of a draft: which products of it this customer does not find yet, what is missing, and the press that puts it right (or who can).
 * Nothing stops the order: the red cell and this say the same.
 */
export function MissingProducts({ missing, customer, prefix, onPrice }: { missing: readonly MissingProduct[]; customer: string; prefix: string; onPrice?: ((styleId: string) => void) | undefined }) {
  const f = useFlowWords()
  if (missing.length === 0) return null
  const count = new Set(missing.map((entry) => entry.style.id)).size
  return (
    <Banner tone="warning" title={f('missing.title', { count, customer })}>
      <ul className="fw-mp">
        {missing.map((entry) => {
          const href = missingDoorOf(entry, prefix)
          return (
            <li key={`${entry.style.id}:${entry.what}`} className="fw-mp-row">
              <span className="fw-mp-words">{f(`missing.${entry.what}`, { product: entry.style.name, customer })}</span>
              {!entry.may ? (
                <span className="fw-mp-who">{entry.who ? f(`missing.who.${entry.what}`, { name: entry.who }) : f('missing.nobody')}</span>
              ) : href ? (
                <Button size="sm" asChild>
                  <Link href={href}>{f(`missing.open.${entry.what}`)}</Link>
                </Button>
              ) : onPrice ? (
                <Button size="sm" variant="primary" onClick={() => onPrice(entry.style.id)}>
                  {f(`missing.open.${entry.what}`)}
                </Button>
              ) : null}
            </li>
          )
        })}
      </ul>
    </Banner>
  )
}
