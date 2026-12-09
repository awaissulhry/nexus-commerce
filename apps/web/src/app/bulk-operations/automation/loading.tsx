import { Skeleton } from '@/design-system/primitives'
import { BulkOperationsFrame } from '../_shell/BulkOperationsFrame'
import s from './automation.module.css'

/** While Automation loads: its frame, the tabs' row and the list card's shape (board Automation-rules). */
export default function AutomationLoading() {
  return (
    <BulkOperationsFrame title="Automation" subtitle="Loading…">
      <div className={s.page} aria-busy="true" aria-label="Loading">
        <Skeleton height={36} width={360} />
        <Skeleton height={420} radius="var(--nds-radius-lg)" />
      </div>
    </BulkOperationsFrame>
  )
}
