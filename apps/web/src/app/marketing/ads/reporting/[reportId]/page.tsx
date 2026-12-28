/** One report of Reporting: `/marketing/ads/reporting/<report>`. */
import { ReportOne } from '../ReportOne'

export const dynamic = 'force-dynamic'

export default async function Page({ params }: { params: Promise<{ reportId: string }> }) {
  const { reportId } = await params
  return <ReportOne key={reportId} reportId={reportId} />
}
