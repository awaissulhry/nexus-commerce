import { officeTitle } from '../../../../../shell/office/page-title'
import { MePage } from '../../../../../areas/me/MePage'

export const generateMetadata = officeTitle('shell:topbar.profile')

/** `/w/<company>/me` — my profile & security (SCR-007; the page lives in areas/me). */
export default function Page({ params }: { params: Promise<{ company: string }> }) {
  return <MePage params={params} />
}
