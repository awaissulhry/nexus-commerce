/**
 * What changes a box to pack, or the list of them, as far as a packer's phone hears it (each is sent to the floor: factory-domain's events):
 * the page and the packer's home read again on it. A message is a hint, never the data; what the floor is not told (the delivery note made,
 * the goods gone) the page finds by reading again while it is in view.
 */
export const BOX_LIVE_TYPES = [
  'shipment.packing_changed',
  'shipping.carton_packed',
  'shipment.packer_changed',
  'shipment.labels_bought',
  'shipment.label_voided',
  'shipment.hold_placed',
  'shipment.hold_released',
  'package.moved',
  'print.job_changed',
] as const
export const boxesReadAgainOn = (type: string): boolean => (BOX_LIVE_TYPES as readonly string[]).includes(type)
/** Changes come in groups (one press is several commands): one read for all of them. */
export const BOXES_PAUSE_MS = 700
