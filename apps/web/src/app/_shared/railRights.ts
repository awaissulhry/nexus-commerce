/**
 * The rows of the menu that a person may open. A row whose own page is closed stays for the lines under it that are open, and then
 * leads to the first of them: Finance may see the change history and not the settings, so "Settings" opens the change history.
 */
import { filterNavByPermission, navPagePermission } from '@/lib/auth/nav-permissions'
import type { RailNavItem } from './AppRail'

const pageOf = (href: string) => href.split(/[?#]/)[0]
export function rowsFor(items: RailNavItem[], has: (permission: string) => boolean): RailNavItem[] {
  return filterNavByPermission(items, has).map((item) => {
    const needs = navPagePermission(pageOf(item.href)), first = item.children?.[0]
    return first && needs !== null && !has(needs) ? { ...item, href: pageOf(first.href) } : item
  })
}
