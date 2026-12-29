'use client'

/**
 * A page of Nexus Advertising: the head band, the room under it, light and dark. Every page that is built new starts with
 * it, and it is all of the frame a page needs to know (with `useWhere` for the choice of channels and markets).
 *
 *   'use client'
 *   import { AdsPage, useWhere } from '../_frame'
 *
 *   export function ProductsClient() {
 *     const where = useWhere()
 *     const { data } = useProducts(where.query, where.ready)      // the choice for the API; wait for `ready`
 *     return (
 *       <AdsPage title="Products" subtitle="What each product earns after its ads." where={{ split: true }} actions={<Dates />}>
 *         {where.has('EBAY') && <EbayFees />}
 *         <ProductList rows={data} by={where.split} />
 *       </AdsPage>
 *     )
 *   }
 *
 * Then give the page its row in `menu.ts`: its address, `where: true` when it follows the choice, no `planned` any more;
 * and take away the rows and pages of today whose job it does now.
 */
import { useEffect, type ReactNode } from 'react'
import { WhereBar, type WhereBarProps } from '../_where/WhereBar'
import { AdsPageHead, type AdsPageHeadProps } from './AdsBand'
import styles from './frame.module.css'

export interface AdsPageProps extends AdsPageHeadProps {
  /** The page follows the choice of channels and markets: the bar stands in its head. */
  where?: boolean | WhereBarProps
  children: ReactNode
}

export function AdsPage({ where, children, ...head }: AdsPageProps) {
  // The scroll box keeps room for its bar, and a page cannot paint there: the box itself takes the ground of the page, or a dark page has a light strip at its right side.
  useEffect(() => { const box = document.getElementById('main-content'); box?.classList.add('nds-theme-responsive'); return () => box?.classList.remove('nds-theme-responsive') }, [])
  return (
    <div className={`nds-theme-responsive ${styles.page}`}>
      <AdsPageHead {...head} bar={where ? <WhereBar {...(where === true ? {} : where)} /> : undefined} />
      <div className={styles.content}>{children}</div>
    </div>
  )
}
