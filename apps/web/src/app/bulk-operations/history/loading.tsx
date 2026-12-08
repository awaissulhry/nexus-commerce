import { Skeleton } from '@/design-system/primitives'
import { BulkOperationsFrame } from '../_shell/BulkOperationsFrame'
import s from './history.module.css'

/** While History loads: its frame, the tabs' row and the list card's shape (board History-runs). */
export default function HistoryLoading() {
  return (
    <BulkOperationsFrame title="History" subtitle="Loading…">
      <div className={s.page} aria-busy="true" aria-label="Loading">
        <Skeleton height={36} width={260} />
        <Skeleton height={420} radius="var(--nds-radius-lg)" />
      </div>
    </BulkOperationsFrame>
  )
}
