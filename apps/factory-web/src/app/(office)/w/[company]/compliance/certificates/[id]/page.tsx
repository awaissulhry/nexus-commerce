import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../shell/office/page-title'
import { CertificateRecord } from '../../../../../../../areas/compliance/certificates/record/CertificateRecord'

export const generateMetadata = officeTitle('titles:office.compliance.certificate')

/** Compliance › Certificates › a certificate (SCR-051; `?tab=coverage|renewals|body`; the old `files` opens Notified body & PDF, `activity` Coverage with the thread — B-TH-267). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <CertificateRecord certificateId={decodeURIComponent(id)} />
    </Suspense>
  )
}
