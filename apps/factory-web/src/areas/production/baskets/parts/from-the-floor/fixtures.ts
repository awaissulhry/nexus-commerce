import { defineDesignScreen } from '../../../../../lib/design/design-screen'
import { PromiseCase } from './PromiseCase'
import type { PromiseWindowModel } from './PromiseWindow'

/** "Change the promise…" on Production now and on the floor's warnings (made up): its button opens it. */
const ready: PromiseWindowModel = { current: '26/02/2027', date: '2027-03-02', reason: 'MATERIAL_LATE', busy: false, problem: null }

export const designScreen = defineDesignScreen<PromiseWindowModel>({
  screen: 'SCR-080-promise',
  title: 'Change the promise (a window)',
  view: PromiseCase,
  part: true,
  cases: [
    { id: 'ready', label: 'Press the button: it opens while the order is read, and the date has the focus', model: ready },
    { id: 'no-promise', label: 'The order has no promise yet, and the save did not go', model: { ...ready, current: null, date: '', problem: 'The order could not be read now. Close and try again.' } },
  ],
})
