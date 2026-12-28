/**
 * Field mapping's URL state: which of the four parts is open, and the File mappings selection.
 * Deep links: `/channels/mapping?channel=EBAY&market=IT` (push rules), `?view=values&field=color`, `?view=files&set=<id>`,
 * `?view=look&part=order`. Pure, so the round trips are tested.
 */
export type MappingView = 'rules' | 'values' | 'files' | 'look'
const VIEWS: readonly MappingView[] = ['rules', 'values', 'files', 'look']

/** A link of the product studio names a channel and no view: it means the push rules. */
export const readMappingView = (value: string | null | undefined): MappingView => (VIEWS.includes(value as MappingView) ? value as MappingView : 'rules')

/** The page address for a view; channel, market and category stay, so a way back lands where it left. */
export function mappingViewHref(currentQuery: string, view: MappingView): string {
  const next = new URLSearchParams(currentQuery)
  next.delete('view')
  for (const key of ['set', 'part', 'rule', 'feed']) next.delete(key)
  // `field` is a channel's field in the push rules and one of our attributes in Values.
  if (view !== 'rules') { next.set('view', view); next.delete('field') }
  const query = next.toString()
  return `/channels/mapping${query ? `?${query}` : ''}`
}

/** The File mappings address with one version selected (or none). */
export function fileSetHref(currentQuery: string, setId: string | null): string {
  const next = new URLSearchParams(currentQuery)
  next.set('view', 'files')
  if (setId) next.set('set', setId)
  else next.delete('set')
  return `/channels/mapping?${next.toString()}`
}
