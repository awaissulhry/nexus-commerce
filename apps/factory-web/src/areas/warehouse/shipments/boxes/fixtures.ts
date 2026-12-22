import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { longBox, sampleBoxes, withCodes, withReceived } from '../../../../lib/box-receipt/design-data'
import { BoxesCardView, type BoxesCardModel } from './view/BoxesCardView'

/** SCR-067-boxes — the shipment record's card "Boxes received", on its Carrier & tracking tab (a section of SCR-067). Made-up data only. */

const card = (over: Partial<BoxesCardModel> = {}): BoxesCardModel => {
  const { boxes = sampleBoxes(), ...rest } = over
  return { failed: false, busy: null, failure: null, ...rest, boxes: boxes && withCodes(boxes) }
}

export const designScreen = defineDesignScreen<BoxesCardModel>({
  screen: 'SCR-067-boxes',
  title: 'Shipment › Carrier & tracking: each box received, by whom and when',
  view: BoxesCardView,
  part: true,
  cases: [
    { id: 'one-received', label: 'One of three received', model: card() },
    { id: 'none', label: 'None received yet: "Mark all 3 received"', model: card({ boxes: withReceived(sampleBoxes(), []) }) },
    { id: 'long', label: 'A box with many lines folds', model: card({ boxes: sampleBoxes({ boxes: [longBox(1), longBox(2)] }) }) },
    { id: 'delivered', label: 'The last box delivered the shipment', model: card({ boxes: { ...withReceived(sampleBoxes(), [1, 2, 3]), state: 'DELIVERED', may: { receive: true, held: null, undoHeld: 'DELIVERED' } } }) },
    { id: 'read-only', label: 'A person who may only read', model: card({ boxes: sampleBoxes({ may: { receive: false, held: null, undoHeld: null } }) }) },
    { id: 'loading', label: 'Loading', model: card({ boxes: null }) },
    { id: 'error', label: 'Could not be read', model: card({ boxes: null, failed: true }) },
  ],
})
