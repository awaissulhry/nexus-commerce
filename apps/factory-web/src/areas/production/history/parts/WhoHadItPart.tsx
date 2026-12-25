'use client'

import Link from 'next/link'
import { History } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import { WithMessages } from '../../../../record-panels/i18n'
import { useOfficeOrNull } from '../../teams/use-office'
import { HISTORY_NAMESPACE, HISTORY_RIGHT, historyHref } from '../model'
import '../history.css'

/**
 * S5 N26 (session-5 plan.md § 2) — "Who had it" on the order page's Production tab, under its work orders and baskets: the history page
 * with this order's filter on. Mounted by areas/sales/orders/record/view/ProductionTab.tsx. Nothing for a reader without the history's right.
 */
export function WhoHadItPart({ prefix, orderId }: { /** `/w/<company>`. */ readonly prefix: string; readonly orderId: string }) {
  const office = useOfficeOrNull()
  if (!office?.session.permissions.includes(HISTORY_RIGHT)) return null
  return (
    <WithMessages namespaces={[HISTORY_NAMESPACE]}>
      <WhoHadIt href={historyHref(prefix, { field: 'order', id: orderId })} />
    </WithMessages>
  )
}

function WhoHadIt({ href }: { readonly href: string }) {
  const t = useT(HISTORY_NAMESPACE)
  return (
    <p className="fw-whist-link">
      <Button size="sm" variant="quiet" asChild>
        <Link href={href}>
          <History size={14} aria-hidden /> {t('whoHadIt')}
        </Link>
      </Button>
    </p>
  )
}
