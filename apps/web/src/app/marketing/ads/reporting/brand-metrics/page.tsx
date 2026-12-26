/** Brand numbers was a page of the menu. It is one of the reports now, at the same address. */
import { ReportOne } from '../ReportOne'

export const dynamic = 'force-dynamic'

export default function Page() {
  return <ReportOne reportId="brand-metrics" />
}
