'use client'

import { useListsNamed } from './lists'

/** Names the lists that this page's programs read by themselves (page-lists.ts) among the page's own, in its language. Draws nothing. */
export function PageProgramLists({ lists }: { readonly lists: readonly string[] }) {
  useListsNamed(lists)
  return null
}
