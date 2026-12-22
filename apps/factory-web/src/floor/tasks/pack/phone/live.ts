/** What changes a box to pack, or the list of them: the page and the packer's home read again on it (a message is a hint, never the data). */
const TYPES: ReadonlySet<string> = new Set([
  'shipment.packing_changed',
  'shipping.carton_packed',
  'shipment.status_changed',
  'shipment.packer_changed',
  'shipment.tracking_changed',
  'shipment.labels_bought',
  'shipment.label_voided',
  'shipment.hold_placed',
  'shipment.hold_released',
  'print.job_changed',
  'quality.hold_placed',
  'quality.hold_released',
  'quality.released',
  'package.changed',
  'ddt.issued',
  'ddt.cancelled',
])
export const boxesReadAgainOn = (type: string): boolean => TYPES.has(type)
/** Changes come in groups (one press is several commands): one read for all of them. */
export const BOXES_PAUSE_MS = 700
