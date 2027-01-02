'use client'

import { Skeleton } from '@nexus/ui/primitives'
import { stripColumnsOf } from '../../../../../../lib/department/model'
import { useFirstReads } from '../../../../../../lib/stand-still/FirstRead'
import type { OrderRecordModel } from '../../record-model'

/** True while the order's board is read for the first time (a moment at the longest): its tiles and its rows have their place until then. */
export const useBasketsCome = (flow: OrderRecordModel['flow']): boolean => useFirstReads(flow?.basketsAsked === true && flow.baskets === null && !flow.basketsProblem)

/** The departments of a short route: fewer than most orders have, so the real tiles never leave a hole. */
const TILES = 4

/** The place of the departments' tiles and of the line under them, as high as they will be: flow-production.css. */
export function TilesCome() {
  return (
    <>
      <div className="fw-dept-strip-room" aria-hidden>
        <div className="fw-dept-strip" style={{ ['--fw-dept-cols' as string]: stripColumnsOf(TILES) }}>
          {Array.from({ length: TILES }, (_, index) => (
            <span key={index} className="fw-pt-tile-comes">
              <Skeleton height="100%" radius="var(--nds-radius-2xl)" />
            </span>
          ))}
        </div>
      </div>
      <span className="fw-pt-passed-comes" aria-hidden>
        <Skeleton height="100%" width="min(480px, 90%)" />
      </span>
    </>
  )
}

/** The place of the baskets' table with so many rows. */
export function BasketRowsCome({ rows }: { readonly rows: number }) {
  return (
    <div className="fw-flow-rows-come" aria-busy="true">
      {Array.from({ length: rows }, (_, index) => (
        <span key={index}>
          <Skeleton height="100%" />
        </span>
      ))}
    </div>
  )
}
