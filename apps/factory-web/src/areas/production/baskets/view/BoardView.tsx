'use client'

import type { CSSProperties } from 'react'
import { Package, RotateCcw } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, InfoTip } from '@nexus/ui/primitives'
import { departmentToneClass } from '../../../../lib/department/model'
import { useT } from '../../../../lib/i18n/provider'
import type { BoardCard } from '../api'
import { BASKETS_NAMESPACE, type BoardColumn } from '../model'
import { PageBand } from '../parts/PageBand'
import { BasketCard } from './BasketCard'
import '../../../../lib/dept-solid/dept-solid.css'
import '../baskets.css'

/**
 * owb-fl9 step 1, owb-fl-lm3b (look match: design § 2, § 6; P/office.js page `board`, P/ui.js boardHTML; P/css/q-office.css .office
 * .board) — Production › Baskets board: the head "Baskets board" and its grey line in the shell's band row (the page's ONE ⓘ there),
 * then one narrow column per department in use and one for Ready to ship: a full coloured head band (the number in its disc, the
 * short name, the count) and the basket cards inside. No filter row (the prototype has none). The columns share the page's width (no
 * dead space at 1440 or 1920); many departments scroll inside the board, never the page. The view fetches nothing.
 */

export interface BoardModel {
  readonly state: 'loading' | 'ready' | 'failed'
  readonly columns: readonly BoardColumn[]
  /** The problem's words key when the read failed. */
  readonly problem: string | null
}

export interface BoardActions {
  readonly onOpen: (card: BoardCard) => void
  readonly onRetry: () => void
}

export function BoardView({ model, actions }: { model: BoardModel; actions: BoardActions }) {
  const t = useT(BASKETS_NAMESPACE)
  return (
    <div className="fw-bb-page">
      <PageBand title={t('board.title')} line={t('board.line')} info={<InfoTip tip={t('board.keys')} />} />

      {model.state === 'failed' ? (
        <Banner
          tone="danger"
          title={t(model.problem ?? 'error.read')}
          action={
            <Button size="sm" onClick={actions.onRetry}>
              <RotateCcw aria-hidden /> {t('board.retry')}
            </Button>
          }
        />
      ) : null}

      {model.state === 'loading' ? <p className="fw-bb-muted">{t('board.loading')}</p> : null}

      {model.state === 'ready' ? (
        <div className="fw-bb-board" role="list" aria-label={t('board.label')} style={{ '--fw-bb-cols': model.columns.length } as CSSProperties}>
          {model.columns.map((column) => (
            <section key={column.key} className={`fw-bb-col ${departmentToneClass(column.department ? column.department.tone : 'emerald')}`} role="listitem" aria-label={column.department ? `${column.department.no} ${column.department.shortName}` : t('column.ready')}>
              <header className="fw-bb-colhead">
                <span className="fw-bb-disc" aria-hidden>
                  {column.department ? column.department.no : <Package />}
                </span>
                <span className="fw-bb-colname" title={column.department && column.department.name !== column.department.shortName ? column.department.name : undefined}>
                  {column.department ? column.department.shortName : t('column.ready')}
                </span>
                <span className="fw-bb-n">{column.cards.length}</span>
              </header>
              <div className="fw-bb-cards">
                {column.cards.length === 0 ? (
                  <p className="fw-bb-none" aria-label={t('column.empty')}>
                    {t('column.none')}
                  </p>
                ) : (
                  column.cards.map((card) => <BasketCard key={card.bundleId} card={card} ready={column.department === null} onOpen={actions.onOpen} />)
                )}
              </div>
            </section>
          ))}
        </div>
      ) : null}
    </div>
  )
}
