import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../shell/office/page-title'
import { LabelRecord } from '../../../../../../../areas/compliance/labels/record/LabelRecord'

export const generateMetadata = officeTitle('titles:office.compliance.label')

/** Compliance › Labels & marking › a label (SCR-053; `?tab=content|versions|prints`). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <LabelRecord templateId={decodeURIComponent(id)} />
    </Suspense>
  )
}
