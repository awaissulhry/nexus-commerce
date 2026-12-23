'use client'

import { Printer } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../lib/i18n/provider'
import { WithMessages } from '../../../record-panels/i18n'
import { PRINT_NS } from '../../sales/orders/record/print/model'
import { ONE_FIRST_NS } from './model'
import { useOneFirst } from './use-one-first'

/** "Start the rest" on a page that shows an order with pieces left without work: one press starts them, prints their papers, and says it with its Undo. What stops it is said under the button. */
export function StartRestButton(props: { readonly orderId: string; readonly number: string; readonly onDone: () => void }) {
  return (
    <WithMessages namespaces={[ONE_FIRST_NS, ...PRINT_NS]}>
      <Door {...props} />
    </WithMessages>
  )
}

function Door({ orderId, number, onDone }: { readonly orderId: string; readonly number: string; readonly onDone: () => void }) {
  const t = useT(ONE_FIRST_NS)
  const door = useOneFirst({ onChanged: onDone })
  return (
    <>
      <Button variant="primary" size="sm" disabled={door.busy} onClick={() => door.makeRest({ id: orderId, number }, false, t('startRest'))}>
        <Printer size={14} aria-hidden /> {t('startRest')}
      </Button>
      {door.stops.length > 0 ? (
        <Banner tone="danger" title={door.stops[0]!}>
          {door.stops.slice(1).map((stop) => (
            <p key={stop}>{stop}</p>
          ))}
        </Banner>
      ) : null}
      {door.element}
    </>
  )
}
