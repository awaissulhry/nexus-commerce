/**
 * One receive line, as the shipment window builds it (an undo of a count, `_window/windowModel.ts`); the Receive desk builds
 * the same two totals in `receiveModel.ts`.
 *
 * `quantityReceived` is the line's new received total; `expectedReceived` is the total the screen showed when the
 * person set it. The server books the difference only while the line still stands at that total. When it has moved
 * (another receiver, another tab) it books nothing for the line and answers 409; the screen re-reads, so the person
 * sees the current total and enters it again. Two receivers on one line both count, and a screen holding an older
 * total never books a lower one over a newer one.
 */
export function receiveLine(itemId: string, shownReceived: number, total: number) {
  return { itemId, quantityReceived: total, expectedReceived: shownReceived }
}
