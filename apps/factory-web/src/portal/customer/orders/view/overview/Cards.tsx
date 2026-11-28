'use client'

import type { ReactNode } from 'react'
import { Button, Pill } from '@nexus/ui/primitives'
import { OverviewCard, Row, RowList, useOverviewWords } from '../../../../../lib/record-overview/Overview'
import type { OverviewRow, PayModel } from '../../overview/model'

/**
 * pp-w2 (w2.3; 10-design § 5.4) — What you pay as the SHARED kit's `OverviewCard` with its rows: the Money tab's round-1 card (until the
 * money read answers). owb-po-lm3: the Overview's own sections are view/overview/LookCards.tsx (the prototype's look).
 */

/** One row of a kit list: label | value (its chip, its quiet line) | its ONE door. */
function ListRow({ row }: { row: OverviewRow }): ReactNode {
  const kit = useOverviewWords()
  return (
    <Row
      label={row.label}
      doors={
        row.door ? (
          <Button asChild size="sm" variant="quiet">
            <a href={row.door.href}>{kit.door(row.door.words)}</a>
          </Button>
        ) : null
      }
    >
      <span className="fw-ro-stack">
        <span>
          {row.value}
          {row.chip ? (
            <>
              {' '}
              <Pill tone={row.chip.tone}>{row.chip.words}</Pill>
            </>
          ) : null}
        </span>
        {row.hint ? <span className="fw-ro-hint">{row.hint}</span> : null}
      </span>
    </Row>
  )
}

/** 5.4 What you pay (price holders only): the order total, each deposit with its part paid, paid, still to pay. */
export function PayCard({ model }: { model: PayModel }): ReactNode {
  return (
    <OverviewCard title={model.title}>
      <RowList label={model.title}>
        {model.rows.map((row) => (
          <ListRow key={row.id} row={row} />
        ))}
      </RowList>
    </OverviewCard>
  )
}
