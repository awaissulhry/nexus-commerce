'use client'

import { useEffect, useRef, type ReactElement } from 'react'
import { useToast } from '@nexus/ui/components'
import { useT } from '../../../lib/i18n/provider'
import { WithMessages } from '../../../record-panels/i18n'
import { useOfficeApi } from '../../../lib/session/context'
import { getShipment } from '../shipments/api'
import { LEAVING_NS } from './model'
import { useLeaving } from './use-leaving'

/** One shipment leaves, on a page that knows no more of it than its id: the same press, questions and message as on the page Shipping. */
export const LeavesNow = (props: { readonly shipmentId: string; readonly onDone: () => void }): ReactElement => (
  <WithMessages namespaces={[LEAVING_NS]}>
    <Press {...props} />
  </WithMessages>
)

function Press({ shipmentId, onDone }: { readonly shipmentId: string; readonly onDone: () => void }): ReactElement {
  const api = useOfficeApi()
  const t = useT(LEAVING_NS)
  const { toast } = useToast()
  const leaving = useLeaving({ onDone })
  // One press is one leaving, also where an effect runs twice.
  const pressed = useRef(false)
  useEffect(() => {
    if (pressed.current) return
    pressed.current = true
    getShipment(api, shipmentId).then(
      (row) => leaving.left([{ id: row.id, number: row.number, version: row.version, noWayBack: row.invoiceTravels === true, noteDay: row.noteDay ?? null, customer: row.party.legalName }]),
      () => toast(t('problem.lost'), 'danger'),
    )
  }, [api, shipmentId, leaving, t, toast])
  return <>{leaving.windows}</>
}
