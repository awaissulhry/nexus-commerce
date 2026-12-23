'use client'

import { StoreThumbnail } from '../../store-address/StoreThumbnail'
import { stepWordsOf } from '../model'
import { AddButton, AddPickers, PortalCell, type AgreedContext } from './AgreedCells'

/**
 * The customer's agreed prices on a phone: one card for each product in a leather, one row for each quantity, with the same presses as the
 * grid's cells. A product with a new price stands first: that is what waits for a yes.
 */
export function AgreedCards({ ctx, adds }: { readonly ctx: AgreedContext; /** The last card asks for the price of another product. */ readonly adds: boolean }) {
  const { t, sheet } = ctx
  const waits = (row: (typeof sheet.rows)[number]): number => (row.cells.some((cell) => cell.state === 'OFFER') ? 0 : 1)
  const rows = [...sheet.rows].sort((a, b) => waits(a) - waits(b))
  return (
    <ul className="fw-agr-cards">
      {rows.map((row) => (
        <li key={`${row.styleId}|${row.materialValueId ?? ''}`} className="fw-agr-pcard">
          <span className="fw-agr-pcardhead">
            <StoreThumbnail src={row.product.picture?.url ?? null} alt={row.product.name} hoverPreview={false} />
            <span className="fw-agr-strong">{row.product.name}</span>
            {row.material ? <span className="fw-agr-mat">{row.material}</span> : null}
          </span>
          <dl className="fw-agr-psteps">
            {sheet.steps.map((step) => {
              const cell = row.cells.find((entry) => entry.stepId === step.id)
              const words = stepWordsOf(step)
              return cell ? (
                <div key={step.id} className={cell.ask ? 'fw-agr-pstep is-asked' : cell.state === 'OFFER' ? 'fw-agr-pstep is-new' : 'fw-agr-pstep'}>
                  <dt>{t('head.pieces', { step: t(words.key, words.params) })}</dt>
                  <dd>
                    <PortalCell ctx={ctx} row={row} cell={cell} wide />
                  </dd>
                </div>
              ) : null
            })}
          </dl>
        </li>
      ))}
      {adds ? (
        <li className="fw-agr-pcard fw-agr-pcardadd">
          <AddPickers ctx={ctx} />
          <AddButton ctx={ctx} />
        </li>
      ) : null}
    </ul>
  )
}
