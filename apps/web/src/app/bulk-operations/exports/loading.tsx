import { Skeleton } from '@/design-system/primitives'
import { BulkOperationsFrame } from '../_shell/BulkOperationsFrame'
import s from './exports.module.css'

/** While Exports loads: its frame, the tabs' row and the list card's shape (board Exports-recent). */
export default function ExportsLoading() {
  return (
    <BulkOperationsFrame title="Exports" subtitle="Loading…">
      <div className={s.page} aria-busy="true" aria-label="Loading">
        <Skeleton height={36} width={220} />
        <Skeleton height={420} radius="var(--nds-radius-lg)" />
      </div>
    </BulkOperationsFrame>
  )
}
