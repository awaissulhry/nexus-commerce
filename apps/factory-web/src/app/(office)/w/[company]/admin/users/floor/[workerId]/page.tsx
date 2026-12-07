import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../../shell/office/page-title'
import { WorkerRecord } from '../../../../../../../../areas/admin/users/record/WorkerRecord'

export const generateMetadata = officeTitle('titles:office.admin.floorWorker')

/** Admin › Users › a floor worker (SCR-011 floor; `?tab=profile|badge`; the old `activity` opens Profile with the thread — B-TH-269). */
export default async function Page({ params }: { params: Promise<{ workerId: string }> }) {
  const { workerId } = await params
  return (
    <Suspense>
      <WorkerRecord workerId={decodeURIComponent(workerId)} />
    </Suspense>
  )
}
