import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { TechPackWindow } from '../../../../../../../areas/products/styles/techpack/window/TechPackWindow'

export const generateMetadata = officeTitle('titles:office.products.techPackPdf')

/**
 * Products › Styles › Tech pack PDF (SCR-306, a window page: WINDOW_PAGES; design tab:styles.techpack): a stored version of a
 * style revision's tech pack (`?style=&rev=&version=`), or the page a scanned QR names (`?scan=<code>`, from `/tech-pack/<code>`).
 */
export default function Page() {
  return (
    <Suspense>
      <TechPackWindow />
    </Suspense>
  )
}
