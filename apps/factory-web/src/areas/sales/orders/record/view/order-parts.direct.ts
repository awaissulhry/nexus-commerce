/** `#later/…/order-parts` in the tests (vitest.config.ts): every part of the order's page at once, so a test draws what a person sees when all is here. */
export { ChangesTab } from '../changes/view/ChangesTab'
export { FilesTab } from './FilesTab'
export { LinesTab } from './LinesTab'
export { MoneyTab } from '../money/view/MoneyTab'
export { OrderWindows } from './OrderWindows'
export { ProductionTab } from './ProductionTab'
export { ShipmentsTab } from './ShipmentsTab'
export const bringTab = async (): Promise<void> => undefined
export const bringOrderParts = async (): Promise<void> => undefined
