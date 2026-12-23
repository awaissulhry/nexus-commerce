import type { ReactNode } from 'react'
import { portalTitle } from '../../../../../../../portal/shell/page-title'

export const generateMetadata = portalTitle('titles:portal.claim')

export default function PageTitleLayout({ children }: { children: ReactNode }) {
  return children
}
