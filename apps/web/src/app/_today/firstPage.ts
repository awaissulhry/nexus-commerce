/**
 * Where a person lands who may not see Today: the first page of the menu that their role may open. Before 2026-12-24 such a person
 * read "Access denied" with a link back to the same page. Pure.
 */
import { buildAppNav } from '../_shared/app-nav'
import { navPagePermission } from '@/lib/auth/nav-permissions'

export function firstPageFor(can: (permission: string) => boolean): string | null {
  for (const { href } of buildAppNav({}, { amazon: true, ebay: true })) {
    const needs = href && href !== '/' ? navPagePermission(href) : null
    if (href && needs && can(needs)) return href
  }
  return null
}
