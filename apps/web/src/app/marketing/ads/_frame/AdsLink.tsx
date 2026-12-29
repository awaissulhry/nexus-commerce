'use client'

import { forwardRef, type ComponentProps } from 'react'
import Link from '@/lib/workspaces/Link'
import { useWhereForLinks } from '../_where/WhereProvider'
import { hrefWithWhere } from '../_where/whereModel'
import { followsWhere, isCommerceHref } from './menu'

type Props = Omit<ComponentProps<typeof Link>, 'href'> & { href: string }

/**
 * A link from one advertising page to another: it keeps the business (`/w/<id>`) and takes the choice of channels and
 * markets along when the page follows it. A page of Commerce opens in a new tab: the two are platforms of their own.
 */
export const AdsLink = forwardRef<HTMLAnchorElement, Props>(function AdsLink({ href, ...rest }, ref) {
  const where = useWhereForLinks()
  const to = where && followsWhere(href) ? hrefWithWhere(href, where) : href
  const away = isCommerceHref(href) ? { target: '_blank', rel: 'noopener' } : {}
  return <Link ref={ref} href={to} {...away} {...rest} />
})
