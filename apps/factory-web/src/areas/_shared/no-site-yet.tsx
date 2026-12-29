import Link from 'next/link'
import type { ReactNode } from 'react'
import { Button } from '@nexus/ui/primitives'

/**
 * A page that is kept per site, and this person sees none. Who makes the sites reads that there is none yet, with the button to the first one; everybody else
 * reads that their role may reach none. `of`: where the page's words stand (`<of>.noSites` of its catalogue). `companyId`: the company whose sites the page
 * shows; the window of a new site stands at it, not at the first one of the group.
 */
export function noSiteYet(prefix: string, mayAdd: boolean | undefined, t: (key: string) => string, of: string, companyId: string | null | undefined): { readonly title: string; readonly description: string; readonly action?: ReactNode } {
  if (!mayAdd) return { title: t(`${of}.noSites.title`), description: t(`${of}.noSites.body`) }
  return {
    title: t(`${of}.noSites.yet`),
    description: t(`${of}.noSites.yetBody`),
    action: (
      <Button size="sm" variant="primary" asChild>
        <Link href={`${prefix}/admin/companies?new=site${companyId ? `&company=${encodeURIComponent(companyId)}` : ''}`}>{t(`${of}.noSites.add`)}</Link>
      </Button>
    ),
  }
}
