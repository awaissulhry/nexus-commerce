'use client'

import { Fragment, useEffect, useState } from 'react'
import Link from 'next/link'
import { ClipboardList } from 'lucide-react'
import { OverviewCard } from '../../../../../lib/record-overview/Overview'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { useOfficeApi } from '../../../../../lib/session/context'
import { WithMessages } from '../../../../../record-panels/i18n'
import type { Order } from '../../api'
import { useFlowWords } from '../flow-words'
import { printStartPreview, readPrintMaterials, type MaterialsRead, type PrintPreview } from '../print/api'
import { PRINT_NS, problemPhraseOf } from '../print/model'
import { Materials } from '../print/view/StartAsks'
import { missingRowsOf, saysWhatIsMissing, SOLVER_HREF, solverHrefOf, type MissingNames } from './model'
import '../take-back/take-back.css'

/**
 * "Before it can print" on the order's page: each thing that is missing, and who solves it. Drawn only for a confirmed order that never printed and
 * lacks something; nothing missing draws nothing. The materials come by name from the one read of the Stock; until it is there the row says the
 * count. `names`: names another owner's read brings (the certificates).
 */
export function BeforePrintPart({ order, prefix, mayPrint, version, names }: { readonly order: Order; readonly prefix: string; readonly mayPrint: boolean; readonly version: number; readonly names?: MissingNames }) {
  const api = useOfficeApi()
  const [preview, setPreview] = useState<PrintPreview | null>(null)
  const [materials, setMaterials] = useState<MaterialsRead | null>(null)
  /** The checks are still read, or could not be: said, so a short list is never taken for the whole one. */
  const [checks, setChecks] = useState<'reading' | 'failed' | 'read'>('reading')
  const asks = saysWhatIsMissing(order)
  useEffect(() => {
    // The print's checks are read only by who may print; everybody else still reads which price comes later.
    if (!asks || !mayPrint) return
    const abort = new AbortController()
    printStartPreview(api, order.id, abort.signal).then(
      (read) => {
        setPreview(read)
        setChecks('read')
      },
      () => (abort.signal.aborted ? undefined : setChecks('failed')),
    )
    readPrintMaterials(api, order.id, abort.signal).then(setMaterials, () => undefined)
    return () => abort.abort()
  }, [api, order.id, version, asks, mayPrint])
  if (!asks) return null
  return (
    <WithMessages namespaces={[...PRINT_NS]}>
      <BeforePrintView rows={missingRowsOf(preview, order.lines, { ...names, ...(materials ? { planned: materials.planned } : {}) })} prefix={prefix} materials={materials} checks={mayPrint ? checks : 'read'} />
    </WithMessages>
  )
}

export function BeforePrintView({ rows, prefix, materials = null, checks = 'read' }: { readonly rows: ReturnType<typeof missingRowsOf>; readonly prefix: string; readonly materials?: MaterialsRead | null; readonly checks?: 'reading' | 'failed' | 'read' }) {
  const f = useFlowWords()
  const p = useT('print-start')
  const locale = useLocale()
  if (rows.length === 0 && checks === 'read') return null
  return (
    <OverviewCard title={f('bp.title')} icon={<ClipboardList aria-hidden />} tone="yellow" count={checks === 'read' ? rows.length : undefined}>
      <ul className="fw-tb-list">
        {rows.map((row, index) => {
          const phrase = row.problem ? problemPhraseOf(row.problem) : null
          const several = row.products.length > 1
          const href = row.problem && !several ? solverHrefOf(row.problem) : SOLVER_HREF[row.solver]
          const about = row.products.map((product, place) => {
            const name = product.name ?? product.code
            const page = several && row.problem ? solverHrefOf({ ...row.problem, product }) : null
            return (
              <Fragment key={product.id}>
                {place > 0 ? ', ' : ''}
                {page ? <Link href={`${prefix}${page}`}>{name}</Link> : name}
              </Fragment>
            )
          })
          const words =
            row.code === 'PRICE' ? f('bp.price', { lines: row.names.join(', '), count: row.count })
            : row.names.length > 0 ? row.names.join(' · ')
            : row.code === 'MATERIAL' ? f('bp.material', { count: materials && materials.missing.length > 0 ? materials.missing.length : row.count })
            : row.code === 'NO_MATERIAL_LIST' ? f('bp.noList')
            : row.problem?.said ? row.problem.said[locale === 'it' ? 'it' : 'en']
            : phrase ? p(phrase.key, phrase.params)
            : (row.problem?.words ?? '')
          return (
            <li key={`${row.code}-${index}`}>
              <span className="fw-tb-said">
                <strong>{about.length > 0 ? <>{about}: </> : null}{words}</strong>
                {row.code === 'MATERIAL' && materials && materials.missing.length > 0 ? <Materials rows={materials.missing} /> : null}
                <small>{f(row.stops ? 'bp.stops' : row.code === 'PRICE' ? 'bp.priceLater' : 'bp.warns')}</small>
              </span>
              <span className="fw-tb-held">
                {f('bp.solves')} {href ? <Link href={`${prefix}${href}`}>{f(`bp.solver.${row.solver}`)}</Link> : f(`bp.solver.${row.solver}`)}
              </span>
            </li>
          )
        })}
      </ul>
      {checks === 'read' ? null : <p className="fw-tb-note" role="status">{f(checks === 'reading' ? 'bp.reading' : 'bp.notRead')}</p>}
    </OverviewCard>
  )
}
