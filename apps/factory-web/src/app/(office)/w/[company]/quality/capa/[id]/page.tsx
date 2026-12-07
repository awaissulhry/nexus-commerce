import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../shell/office/page-title'
import { CapaRecord } from '../../../../../../../areas/quality/capa/record/CapaRecord'

export const generateMetadata = officeTitle('titles:office.quality.correctiveAction')

/** Quality › Corrective actions › a CAPA or an 8D (SCR-146-record; `?tab=problem|actions|report`; the old `activity` opens Problem with the thread — B-TH-266). */
export default async function CapaRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <CapaRecord capaId={decodeURIComponent(id)} />
    </Suspense>
  )
}
