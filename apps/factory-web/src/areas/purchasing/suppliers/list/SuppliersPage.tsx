'use client'

import { useEffect, useMemo, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { FileQuestion } from 'lucide-react'
import { Skeleton } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import { useOfficeApi } from '../../../../lib/session/context'
import { WithMessages } from '../../../../record-panels/i18n'
import { countParties } from '../../../parties/_shared/api'
import { PartiesList, type ListDepthArgs } from '../../../parties/_shared/PartiesList'
import { partyName, type SideBar } from '../../../parties/_shared/model'
import { NS, requestHeld } from '../depth/model'
import '../depth/depth.css'
import { expiringTerm, onlyExpiring, suppliersBar, withExpiring } from './bar' // N33
import { useDocumentsColumn } from './columns'
import { SupplierImport } from './SupplierImport'
import { useSupplierDocuments } from './use-documents'
import { RequestDialog } from './view/RequestDialog'

/**
 * `/w/<company>/purchasing/suppliers` (SCR-056): the shared parties list seen from Purchasing, with its W2b parts
 * (B-W2b-334): the band's Import (the parties importer with the supplier columns), the Documents column, the "Documents
 * expiring in 30 days" tile and Request documents N on a selection. N33: the filter bar; the tile picks "Documents: expiring" in it
 * (the older `?docs=expiring` reads as that pick), so it counts under the bar and the search like every other tile.
 */
export function SuppliersPage() {
  return (
    <WithMessages namespaces={['parties', NS]}>
      <Suppliers />
    </WithMessages>
  )
}

/** The tile's number: the suppliers its press shows (null: it could not be counted; undefined: not yet). */
function useExpiringCount(list: ListDepthArgs): number | null | undefined {
  const api = useOfficeApi()
  const { terms, asOf } = list
  const key = JSON.stringify({ ...terms, f: expiringTerm(terms.f ?? '') })
  const [count, setCount] = useState<{ key: string; value: number | null } | null>(null)
  useEffect(() => {
    let current = true
    countParties(api, JSON.parse(key)).then(
      (value) => current && setCount({ key, value }),
      () => current && setCount({ key, value: null }),
    )
    return () => {
      current = false
    }
  }, [api, key, asOf])
  return count?.value
}

function Suppliers() {
  const t = useT(NS)
  const p = useT('parties')
  const router = useRouter()
  const pathname = usePathname() ?? ''
  const params = useSearchParams()
  const docs = useSupplierDocuments()
  const columns = useDocumentsColumn(docs.byParty, docs.summary.status === 'error' ? docs.summary.problem : null)
  const bar = useMemo<SideBar>(
    () => suppliersBar({ status: (value) => p(`status.${value}`), supplierKind: (value) => t(`kind.${value}`), documents: (value) => t(`list.documentsState.${value}`), kind: (value) => p(`kind.${value}`), taxMode: (value) => p(`taxMode.${value}`) }),
    [p, t],
  )
  // An older link or saved view of the expiring documents.
  const older = params?.get('docs') === 'expiring' ? withExpiring(params) : null
  useEffect(() => {
    if (older !== null) router.replace(`${pathname}${older}`, { scroll: false })
  }, [older, pathname, router])

  return (
    <>
      <PartiesList
        side="suppliers"
        columns={columns}
        bar={bar}
        headActions={(reload) => (
          <SupplierImport
            importer="parties.parties"
            onApplied={() => {
              reload()
              docs.reload()
            }}
          />
        )}
        depth={(list) => {
          const on = onlyExpiring(list.bar.term)
          const expiring = useExpiringCount(list)
          const held = requestHeld(docs.can, list.selectedRows.length)
          return {
            tiles: [
              {
                label: t('tile.expiring'),
                value: expiring === undefined ? <Skeleton width={36} height={22} /> : expiring === null ? '—' : String(expiring),
                hint: expiring === null ? t('tile.unknown') : t('tile.expiringHint'),
                active: on,
                onClick: () => list.bar.onTerm(on ? expiringTerm(list.bar.term, false) : expiringTerm(list.bar.term)),
              },
            ],
            // F-CL-103 (settle T16): Request documents is the bar's second act (after Check VIES, before Export); not drawn without the
            // right to ask (held only by the selection: none, or more than the cap).
            acts: docs.can.ask
              ? [
                  {
                    id: 'request',
                    order: 20,
                    label: t('list.request', { count: list.selectedRows.length }),
                    icon: <FileQuestion size={13} aria-hidden />,
                    held: held ? t(held.key, held.params) : null,
                    run: () => docs.request.open(list.selectedRows.map((row) => ({ id: row.id, name: partyName(row) }))),
                  },
                ]
              : [],
          }
        }}
      />
      <RequestDialog run={docs.request.run} today={docs.today} onDue={docs.request.onDue} onSend={docs.request.onSend} onClose={docs.request.onClose} />
    </>
  )
}
