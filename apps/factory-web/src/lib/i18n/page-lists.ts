import type { PageLists } from './page-lists-build'

/**
 * The lists that the programs of a page read by themselves, by its address (server only; page-lists-build.ts says how they are known). Nothing under
 * `next dev`: there each part waits for its own (record-panels/i18n.tsx).
 */
const KNOWN: PageLists = process.env.FACTORY_WEB_PAGE_LISTS ? (JSON.parse(process.env.FACTORY_WEB_PAGE_LISTS) as PageLists) : { lists: [], pages: {} }

export type FindLists = (path: string | null) => readonly string[]
export function findListsIn({ lists, pages }: PageLists): FindLists {
  const dynamic = (route: string) => (route.match(/\[/g) ?? []).length
  // A page with its own name wins over one with a place for any (`/orders/new`, `/orders/[id]`).
  const routes = Object.entries(pages)
    .sort(([a], [b]) => dynamic(a) - dynamic(b))
    .map(([route, places]) => ({ is: new RegExp(`^${route.replace(/\[\.\.\.[^\]]+\]/g, '.+').replace(/\[[^\]]+\]/g, '[^/]+')}/?$`), lists: places.map((place) => lists[place]!) }))
  return (path) => routes.find(({ is }) => is.test((path ?? '').split('?')[0]!))?.lists ?? []
}
export const programListsOf = findListsIn(KNOWN)
