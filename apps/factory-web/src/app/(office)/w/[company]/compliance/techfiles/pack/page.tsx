import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../shell/office/page-title'
import { PackWindow } from '../../../../../../../areas/compliance/techfiles/window/PackWindow'

export const generateMetadata = officeTitle('titles:office.compliance.evidencePackPdf')

/** Compliance › Technical files › Evidence pack (PDF) (SCR-326, a new tab, design tab:tf-pack-pdf): `?pack=<id>`. */
export default function Page() {
  return (
    <Suspense>
      <PackWindow />
    </Suspense>
  )
}
