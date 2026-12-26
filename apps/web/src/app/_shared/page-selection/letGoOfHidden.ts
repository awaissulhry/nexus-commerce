/**
 * A search that hides ticked rows lets their ticks go: an action for many reaches only rows a person can see.
 *
 * A page that filters its own rows (`rowData`) needs nothing: a row that leaves the data loses its tick, and the grid says so. Only
 * a grid that hides rows itself (`quickFilterText`) keeps them ticked. "Set 3 selected to 0" stood over one row in the stock
 * window (2026-12-24). Call it from `onModelUpdated`; never in a grid that pages, where the ticks of other pages stay.
 */
export interface TickedGrid<N extends { displayed: boolean }> {
  getSelectedNodes: () => N[]
  setNodesSelected: (change: { nodes: N[]; newValue: boolean }) => unknown
}
export function letGoOfHidden<N extends { displayed: boolean }>(api: TickedGrid<N>): number {
  const hidden = api.getSelectedNodes().filter((node) => !node.displayed)
  if (hidden.length > 0) api.setNodesSelected({ nodes: hidden, newValue: false })
  return hidden.length
}
