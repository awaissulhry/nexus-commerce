/** Reporting: Business, Brand, Explorer, By hour and the reports. Old links to its parts go on working. */
import { movedTo, type OldQuery } from '../_shared/movedTo'
import { movedOn } from './address'
import { REPORT_CATALOGUE } from './catalogue'
import { Reporting } from './Reporting'

export const dynamic = 'force-dynamic'

export default async function Page({ searchParams }: { searchParams: OldQuery }) {
  const to = movedOn(await searchParams)
  return to ? movedTo(to, searchParams) : <Reporting reports={REPORT_CATALOGUE.length} />
}
