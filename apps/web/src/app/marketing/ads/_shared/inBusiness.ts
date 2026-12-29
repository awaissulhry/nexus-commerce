/**
 * An ads address for a plain `<a>` the design system draws itself (a row's ⋯ menu): the business of this tab in front.
 * The menu knows no router, so an address without `/w/<id>` leaves the server to guess the business from the page the
 * person came from; opened in a new tab without a referrer it ends on the business picker. Everywhere else the workspace
 * `Link` and `useRouter` add it by themselves. Guard: scripts/check-workspace-links.mjs.
 */
import { browserWorkspaceId, workspaceHref } from '@/lib/workspaces/paths'

export const inBusiness = (href: string): string => workspaceHref(browserWorkspaceId(), href)
