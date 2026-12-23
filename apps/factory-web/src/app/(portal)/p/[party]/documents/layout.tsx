import type { ReactNode } from 'react'
import { portalTitle } from '../../../../../portal/shell/page-title'

/** gh-b-16: the page here is a client component, which cannot name itself: its tab title, in the reader's own language. */
export const generateMetadata = portalTitle({ CUSTOMER: 'portal:nav.moneyPapers', other: 'portal:nav.documents' }, { permission: 'portal.payments.view', key: 'portal:nav.papers' })

export default function PageTitleLayout({ children }: { children: ReactNode }) {
  return children
}
