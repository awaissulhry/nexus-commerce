/** "Apply formula to selected products…" — when it can run, and the reason when it cannot (never a grey line without one). */
export function bulkFormulaOffer(f: { selected: number; listings: number; ready: boolean; canEdit: boolean }): { disabled: boolean; description: string } {
  const why = !f.canEdit ? 'Your role cannot change products.'
    : !f.selected ? 'Tick one or more rows first.'
      : f.listings > 1 ? 'The ticked rows belong to different listings. Tick rows of one listing.'
        : !f.ready ? 'The formulas are still loading.' : null
  return { disabled: why !== null, description: why ?? `One formula for the ${f.selected === 1 ? 'ticked row' : `${f.selected.toLocaleString('en')} ticked rows`}, with a preview` }
}
