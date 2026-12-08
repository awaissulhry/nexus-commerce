import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../shell/office/page-title'
import { TechFileRecord } from '../../../../../../../areas/compliance/techfiles/record/TechFileRecord'

export const generateMetadata = officeTitle('titles:office.compliance.technicalFile')

/** Compliance › Technical files › a technical file (SCR-120-file; `?tab=annex|risk|tests|production|pack`; the old `activity` opens the Annex III checklist with the thread — B-TH-267, `?rev=`, `?share=`). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <TechFileRecord fileId={decodeURIComponent(id)} />
    </Suspense>
  )
}
