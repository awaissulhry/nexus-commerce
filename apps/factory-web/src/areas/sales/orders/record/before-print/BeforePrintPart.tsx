'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ClipboardList } from 'lucide-react'
import { OverviewCard } from '../../../../../lib/record-overview/Overview'
import { useT } from '../../../../../lib/i18n/provider'
import { useOfficeApi } from '../../../../../lib/session/context'
import { WithMessages } from '../../../../../record-panels/i18n'
import type { Order } from '../../api'
import { useFlowWords } from '../flow-words'
import { printStartPreview, type PrintPreview } from '../print/api'
import { PRINT_NS, problemPhraseOf } from '../print/model'
import { missingRowsOf, saysWhatIsMissing, SOLVER_HREF, type MissingNames } from './model'
import '../take-back/take-back.css'

/**
 * "Before it can print" on the order's page: each thing that is missing, and who solves it. Drawn only for a confirmed order that never printed and
 * lacks something; nothing missing draws nothing. `names`: the names of the materials and of the certificates, from the ONE read of their owners;
 * until they are there the row says the count.
 */
export function BeforePrintPart({ order, prefix, mayPrint, version, names }: { readonly order: Order; readonly prefix: string; readonly mayPrint: boolean; readonly version: number; readonly names?: MissingNames }) {
  const api = useOfficeApi()
  const [preview, setPreview] = useState<PrintPreview | null>(null)
  const asks = saysWhatIsMissing(order)
  useEffect(() => {
    // The print's checks are read only by who may print; everybody else still reads which price comes later.
    if (!asks || !mayPrint) return
    const abort = new AbortController()
    printStartPreview(api, order.id, abort.signal).then(setPreview, () => undefined)
    return () => abort.abort()
  }, [api, order.id, version, asks, mayPrint])
  if (!asks) return null
  return (
    <WithMessages namespaces={[...PRINT_NS]}>
      <BeforePrintView rows={missingRowsOf(preview, order.lines, names)} prefix={prefix} />
    </WithMessages>
  )
}

export function BeforePrintView({ rows, prefix }: { readonly rows: ReturnType<typeof missingRowsOf>; readonly prefix: string }) {
  const f = useFlowWords()
  const p = useT('print-start')
  if (rows.length === 0) return null
  return (
    <OverviewCard title={f('bp.title')} icon={<ClipboardList aria-hidden />} tone="yellow" count={rows.length}>
      <ul className="fw-tb-list">
        {rows.map((row, index) => {
          const phrase = row.problem ? problemPhraseOf(row.problem) : null
          const href = SOLVER_HREF[row.solver]
          const words =
            row.code === 'PRICE' ? f('bp.price', { lines: row.names.join(', '), count: row.count })
            : row.names.length > 0 ? row.names.join(' · ')
            : row.code === 'MATERIAL' ? f('bp.material', { count: row.count })
            : row.code === 'NO_MATERIAL_LIST' ? f('bp.noList')
            : phrase ? p(phrase.key, phrase.params)
            : (row.problem?.words ?? '')
          return (
            <li key={`${row.code}-${index}`}>
              <span className="fw-tb-said">
                <strong>{words}</strong>
                <small>{f(row.stops ? 'bp.stops' : row.code === 'PRICE' ? 'bp.priceLater' : 'bp.warns')}</small>
              </span>
              <span className="fw-tb-held">
                {f('bp.solves')} {href ? <Link href={`${prefix}${href}`}>{f(`bp.solver.${row.solver}`)}</Link> : f(`bp.solver.${row.solver}`)}
              </span>
            </li>
          )
        })}
      </ul>
    </OverviewCard>
  )
}
