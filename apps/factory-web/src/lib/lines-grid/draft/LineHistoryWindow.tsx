'use client'

import { useMemo } from 'react'
import type { ReadOrderLog } from '../../change-log/api'
import { OrderChangeLog } from '../../change-log/OrderChangeLog'
import { Modal } from '../../i18n/ds-parts'

/** Session 2 PR 4 — History of ONE line of a Draft / Sent order: the order's own log, the rows that name this line (its files too). */
export function LineHistoryWindow({ lineId, title, log, onClose }: { readonly lineId: string; readonly title: string; readonly log: (lineId: string) => ReadOrderLog; readonly onClose: () => void }) {
  const read = useMemo(() => log(lineId), [log, lineId])
  return (
    <Modal open onClose={onClose} title={title} size="lg">
      <OrderChangeLog read={read} />
    </Modal>
  )
}
