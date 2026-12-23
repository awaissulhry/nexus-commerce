'use client'

import { Fragment } from 'react'
import Link from 'next/link'
import { ClipboardList } from 'lucide-react'
import { OverviewCard } from '../../../../../lib/record-overview/Overview'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import { useFlowWords } from '../flow-words'
import type { MaterialsRead } from '../print/api'
import { PRINT_NS, problemPhraseOf, saidOf } from '../print/model'
import { Materials } from '../print/view/StartAsks'
import { checkHrefOf, NO_DOORS, SOLVER_HREF, solverHrefOf, type BeforePrint, type CheckDoors } from './model'
import '../take-back/take-back.css'

/**
 * "Before it can print" on the order's page: each thing that is missing, and who solves it. Drawn only for a confirmed order that never printed and
 * lacks something; nothing missing draws nothing. The materials come by name from the one read of the Stock; until it is there the row says the
 * count. The page reads it once (use-before-print) and its next step, its button and what waits say the same.
 */
export function BeforePrintPart({ before, prefix }: { readonly before: BeforePrint | null | undefined; readonly prefix: string }) {
  if (!before) return null
  return (
    <WithMessages namespaces={[...PRINT_NS]}>
      <BeforePrintView rows={before.rows} prefix={prefix} materials={before.materials} checks={before.checks} doors={before.doors} />
    </WithMessages>
  )
}

export function BeforePrintView({ rows, prefix, materials = null, checks = 'read', doors = NO_DOORS }: { readonly rows: BeforePrint['rows']; readonly prefix: string; readonly materials?: MaterialsRead | null; readonly checks?: 'reading' | 'failed' | 'read'; readonly doors?: CheckDoors }) {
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
          const href = row.code === 'MATERIAL' && row.solver === 'QUALITY' && materials ? checkHrefOf(materials.missing, doors) : row.problem && !several ? solverHrefOf(row.problem) : SOLVER_HREF[row.solver]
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
            : row.code === 'MATERIAL' && materials && materials.missing.length > 0 ? f('bp.material', { count: materials.missing.length })
            : row.code === 'NO_MATERIAL_LIST' ? f('bp.noList')
            : row.problem?.said ? saidOf(row.problem, locale)
            : phrase ? p(phrase.key, phrase.params)
            : (row.problem?.words ?? '')
          return (
            <li key={`${row.code}-${index}`}>
              <span className="fw-tb-said">
                <strong>{about.length > 0 ? <>{about}: </> : null}{words}</strong>
                {row.code === 'MATERIAL' && materials && materials.missing.length > 0 ? <Materials rows={materials.missing} prefix={prefix} doors={doors} /> : null}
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
