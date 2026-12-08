import { redirect } from 'next/navigation'
export const dynamic = 'force-dynamic'
/** The schedules are History's Scheduled tab now (HIST-1, plan D9; lead ruling 12-08). */
export default function BulkOperationsSchedulesPage() {
  redirect('/bulk-operations/history?tab=scheduled')
}
