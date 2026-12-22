import { StaleVersionError } from '../../../core/command'

/** How often an act on a box is tried when other people act on the same shipment in the same moment. */
const TRIES = 5

/**
 * An act on a box names no version: a person at a pallet does not lose a press because a colleague received the next box in the same
 * moment. When the command's own read of the version lost that race nothing was written; it runs again and reads what the other wrote.
 */
export async function again<Result>(act: () => Promise<Result>): Promise<Result> {
  for (let tried = 1; ; tried++) {
    try {
      return await act()
    } catch (error) {
      if (!(error instanceof StaleVersionError) || tried === TRIES) throw error
    }
  }
}
