/**
 * Outbound v2 (P1 §1a) — the toolbar count while rows are ticked, with the offer to take every matching row
 * (boards O02d, O18–O21, O23–O24, O27, O33, F03). Put it in `GridToolbar`'s `count` while rows are ticked:
 *
 *   <GridToolbar count={ticked > 0 ? <SelectAllMatching ticked={3} onPage={50} total={64} all={false}
 *     noun={{ one: 'order', other: 'orders' }} onSelectAll={…} /> : '64 orders'}>…
 *
 * The page's own Clear button stays in its selection actions (the boards draw it there).
 */
import { memo } from 'react'

import { Button } from '../../primitives/Button'
import { offerAll, selectAllWords, selectionWords, type SelectAllMatchingLabels, type SelectAllState } from './selectAllWords'

export interface SelectAllMatchingProps extends SelectAllState {
  /** Take every matching row (the page then acts on the filter, in calls of at most 200 ids). */
  onSelectAll: () => void
  labels?: Partial<SelectAllMatchingLabels>
}

export const SelectAllMatching = memo(function SelectAllMatching({ onSelectAll, labels, ...state }: SelectAllMatchingProps) {
  return (
    <>
      {selectionWords(state, labels)}
      {offerAll(state) && (
        <>
          {' · '}
          <Button variant="link" size="sm" onClick={onSelectAll}>{selectAllWords(state.total, labels)}</Button>
        </>
      )}
    </>
  )
})
