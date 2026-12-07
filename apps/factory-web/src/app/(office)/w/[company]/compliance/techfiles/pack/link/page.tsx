import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../../shell/office/page-title'
import { AuthorityPreview } from '../../../../../../../../areas/compliance/techfiles/link/AuthorityPreview'

export const generateMetadata = officeTitle('titles:office.compliance.authorityLinkPreview')

/** Compliance › Technical files › Authority link preview (SCR-327, a new tab, design tab:tf-authority): `?pack=<id>`. */
export default function Page() {
  return (
    <Suspense>
      <AuthorityPreview />
    </Suspense>
  )
}
