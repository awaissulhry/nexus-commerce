'use client'
import NextLink from 'next/link'
import { usePathname } from 'next/navigation'
import { forwardRef, type ComponentProps } from 'react'
import { leavesBusiness, workspaceFromPath, workspaceHref } from './paths'
const Link = forwardRef<HTMLAnchorElement, ComponentProps<typeof NextLink>>(function WorkspaceLink({ href, ...props }, ref) {
  const id = workspaceFromPath(usePathname() ?? '/')
  const scoped = typeof href === 'string' ? workspaceHref(id, href) : href.hostname || href.host || href.protocol ? href : { ...href, pathname: workspaceHref(id, href.pathname ?? '/') }
  // Another business is always a new page, so this one is a plain link.
  if (typeof scoped === 'string' && leavesBusiness(scoped, id)) {
    const { replace: _r, scroll: _s, shallow: _h, passHref: _p, prefetch: _f, legacyBehavior: _l, as: _a, locale: _o, onNavigate: _n, ...plain } = props
    return <a {...plain} ref={ref} href={scoped} />
  }
  return <NextLink {...props} ref={ref} href={scoped} />
})
export default Link
export type { LinkProps } from 'next/link'
