/** Change history: which kind a change is, and how its old and new values read. Pure. */

export const HISTORY_KINDS = ['prices', 'stock', 'texts', 'listings', 'orders', 'settings', 'channels', 'ads', 'other'] as const
export type HistoryKind = (typeof HISTORY_KINDS)[number]

/** The things that the audit log names, by kind. Names in capitals are the ads' own (CAMPAIGN, AD_TARGET, …). */
const THINGS: Partial<Record<HistoryKind, readonly string[]>> = {
  texts: ['Product', 'ProductImage', 'DigitalAsset', 'BrandStory', 'APlusContent', 'AplusDocument', 'Terminology', 'ProductTranslation', 'MediaPlan', 'BrandKit', 'BrandVoice'],
  listings: ['ChannelListing', 'ProductListingAlias', 'ListingWizard', 'LISTING', 'AmazonCockpit', 'CatalogLink', 'PublishAction', 'ChannelListingClaim', 'WizardTemplate'],
  prices: ['PriceChange', 'RepricingRule', 'PriceSale', 'RepricerRun', 'RetailEvent', 'PricingRule'],
  stock: ['Lot', 'StockPoolGrant', 'ReplenishmentRule', 'FbaAutomationProposal', 'ProductPackage', 'ProductCaseSize'],
  orders: ['Order', 'OrderNotTaken', 'Shipment', 'Return', 'Refund', 'InboundShipment', 'InboundDiscrepancy', 'PurchaseOrder', 'Customer', 'BuyerThread', 'BuyerMessage', 'ChannelCancel', 'Supplier', 'FbaInboundClaim', 'PickupSchedule', 'Review', 'ReturnPolicy'],
  settings: ['Settings', 'BrandSettings', 'User', 'Role', 'Invitation', 'Workspace', 'WorkspaceMembership', 'MessageSettings', 'MessageRule', 'MessageTemplate', 'MessageSource', 'AutomationSwitch', 'AutomationRule', 'NotificationWebhook', 'CustomAttribute', 'Carrier', 'ScheduledExport', 'AgentTool', 'AssortmentShare'],
  channels: ['ChannelConnection', 'ChannelApp', 'Channel', 'ChannelMappingSet', 'FieldValueMap', 'SizeScaleMap'],
}
/** Never in the list: sign-ins stand in My account, the bookkeeping of an Undo stands on the change it took back, and a price change stands there with its old and new price from the price log (many prices at once have one row more: `history.service.ts`). */
export const NOT_LISTED = ['Auth', 'PasswordReset', 'Undo', 'PriceChange', 'CostLayers', 'YearEndSnapshot']
export const thingsOf = (kind: HistoryKind): readonly string[] => THINGS[kind] ?? []
export const ALL_NAMED = Object.values(THINGS).flat()

export function kindOfThing(entityType: string): HistoryKind {
  for (const kind of HISTORY_KINDS) if (thingsOf(kind).includes(entityType)) return kind
  return entityType === entityType.toUpperCase() || entityType === 'campaign' ? 'ads' : 'other'
}

const FIELD_WORDS: Record<string, string> = {
  first: 'First day', last: 'Last day',
  basePrice: 'Price', price: 'Price', costPrice: 'Cost', name: 'Title', title: 'Title', description: 'Description', bulletPoints: 'Bullet points', keywords: 'Search words', status: 'State', sku: 'SKU', brand: 'Brand',
  displayName: 'Name', businessName: 'Company name', companyName: 'Company name', piva: 'VAT number', codiceFiscale: 'Tax code', sdiCode: 'SDI code', pecEmail: 'PEC address', poApprovalThreshold: 'Ask over', poApprovalMode: 'When somebody must say yes',
  defaultPoNotes: 'Text on purchase orders', signatureBlockText: 'Signature', addressLine1: 'Street', addressLines: 'Address', city: 'City', postalCode: 'Postcode', country: 'Country', email: 'E-mail', phone: 'Phone', website: 'Website', timezone: 'Time zone',
  mailKey: 'Key of the mail service', mailDomain: 'Domain of the mails', mailSender: 'Before the @', mailsOn: 'Our own mails', buyerMails: 'Mails to buyers by themselves', chatMailbox: 'Mailbox for the chats',
  paidCounts: 'Shipping and discounts count', takingsFrom: 'Takings from',
}
export function fieldName(field: string): string {
  const key = field.replace(/^attr_/, '')
  if (FIELD_WORDS[key]) return FIELD_WORDS[key]
  const plain = key.replace(/[_.]+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').trim().toLowerCase()
  return plain.charAt(0).toUpperCase() + plain.slice(1)
}

/** Fields that a person sees only with the right to see money. */
export const MONEY_FIELD = /cost|margin|profit|payout|\bfee|supplierPrice|unitPrice|buyPrice/i
const SECRET_FIELD = /password|secret|token|hash|credential|recovery/i

/** A stored moment by the shop's clock, as the page writes its own times (web: channels/_lib/words.ts). */
const CLOCK = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const DAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })
const bag = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {})
/** A stored value as words: long texts as their length, lists as their number. Null = empty. */
export function valueWords(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'boolean') return value ? 'On' : 'Off'
  if (typeof value === 'number') return String(value)
  if (typeof value === 'string') return /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(value) ? CLOCK.format(new Date(value)) : /^\d{4}-\d\d-\d\d$/.test(value) ? DAY.format(new Date(`${value}T12:00:00Z`)) : value.length > 48 ? `${value.length} letters` : value
  if (Array.isArray(value)) return value.length === 0 ? null : value.every((v) => typeof v === 'string') && value.join(', ').length <= 48 ? value.join(', ') : `${value.length} ${value.length === 1 ? 'line' : 'lines'}`
  return 'changed'
}

/** Fields that hold a state or a kind in capitals. A SKU, a code or a name in capitals is never one of them. */
const STATE_FIELD = /(?:status|state|kind|type|mode|reason|scope|role|method|condition|severity|outcome|decision)$/i
const STATES: Record<string, string> = {
  RESTOCKED: 'Back on the shelf', RECEIVED: 'Arrived', REFUNDED: 'Paid back', REQUESTED: 'Asked for', SUBMITTED: 'Sent', PROCESSING: 'To ship', PENDING: 'Waits', IN_TRANSIT: 'On the way', RECEIVING: 'Being unpacked', AWAITING_REVIEW: 'Waits for a yes', REVIEW: 'Waits for a yes',
  CLOSED: 'Closed', AUTHORIZED: 'Approved', DENIED: 'Said no', DECLINED: 'Said no', REJECTED: 'Said no', SCRAPPED: 'Thrown away', NOT_REQUIRED: 'Not needed', FBA: 'Amazon ships (FBA)', FBM: 'We ship (FBM)',
}
/** A stored state as a person says it: "RESTOCKED" is "Back on the shelf", an unknown one loses its capitals ("PARTIALLY_RECEIVED": "Partially received"). */
export const fieldWords = (field: string, value: unknown): string | null => (typeof value === 'string' && STATE_FIELD.test(field) && /^[A-Z]{2,}(?:_[A-Z]+)*$/.test(value)
  ? STATES[value] ?? value.charAt(0) + value.slice(1).toLowerCase().replace(/_/g, ' ')
  : valueWords(value))

export interface HistoryChange { label: string; from: string | null; to: string | null; currency: string | null; /** The value before was not kept. */ unknownBefore?: true }
/** What an audit row changed: one line for each field, the hidden ones left out. */
export function changesOf(row: { entityType?: string; action: string; before: unknown; after: unknown }, seesMoney: boolean): { changes: HistoryChange[]; hidden: number } {
  const before = bag(row.before), after = bag(row.after)
  // A cell of the product sheet: { field, value }.
  if (typeof after.field === 'string' && 'value' in after) {
    if (SECRET_FIELD.test(after.field) || (!seesMoney && MONEY_FIELD.test(after.field))) return { changes: [], hidden: 1 }
    const known = 'value' in before
    return { changes: [{ label: fieldName(after.field), from: known ? fieldWords(after.field, before.value) : null, to: fieldWords(after.field, after.value), currency: null, ...(known ? {} : { unknownBefore: true as const }) }], hidden: 0 }
  }
  const made = MADE[`${row.entityType ?? ''}·${row.action}`]
  if (made) return { changes: [{ label: made.label, from: null, to: made.to(after), currency: null }], hidden: 0 }
  if (WHOLE[`${row.entityType ?? ''}·${row.action}`]) return { changes: [], hidden: 0 }
  // An order that waits reads as one line: since when it waits, or that it goes on.
  if (row.action === 'order.wait' || row.action === 'order.wait.end') {
    // A hold with no end (order-wait.ts UNTIL_RELEASED) has no time to show: why it was held, and that somebody let it go.
    if (after.kind === 'UNTIL_RELEASED') return { changes: [{ label: 'Held until it is released', from: null, to: valueWords(after.reason), currency: null }], hidden: 0 }
    if (before.kind === 'UNTIL_RELEASED') return { changes: [{ label: 'On hold', from: valueWords(before.reason), to: 'released', currency: null }], hidden: 0 }
    const until = valueWords(before.until), next = valueWords(after.until)
    return { changes: [{ label: 'Waits until', from: until, to: row.action === 'order.wait' ? next ?? valueWords(after.reason) : 'goes on', currency: null }], hidden: 0 }
  }
  const skip = /^(id|workspaceId|updatedAt|createdAt|version|deletedAt|.*Id)$/
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => !skip.test(k) && JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null))
  // One save of the company writes its name and address two times (for Nexus, and as documents print them), and since when a time zone counts.
  const twice = (k: string) => (k === 'companyName' && 'businessName' in after) || (k === 'addressLines' && ['addressLine1', 'addressLine2', 'postalCode', 'city', 'state', 'country'].some((f) => f in after)) || k === 'timezoneSince'
  const shown = keys.filter((k) => !SECRET_FIELD.test(k) && (seesMoney || !MONEY_FIELD.test(k)) && !twice(k))
  // An amount kept in cents reads as money: "Cost: €9.80", never "Cost cents: 980".
  const cents = (k: string, v: unknown) => (typeof v === 'number' ? (v / 100).toFixed(2) : valueWords(v))
  return { changes: shown.map((k) => (/Cents$/.test(k) ? { label: fieldName(k.replace(/Cents$/, '')), from: cents(k, before[k]), to: cents(k, after[k]), currency: 'EUR' } : { label: fieldName(k), from: fieldWords(k, before[k]), to: fieldWords(k, after[k]), currency: null })), hidden: keys.filter((k) => !twice(k)).length - shown.length }
}

/** A thing that was made: its number or its days, not the first field of the many it was made with ("Last: 2027-01-08"). */
const MADE: Record<string, { label: string; to: (after: Record<string, unknown>) => string | null }> = {
  'Product·create': { label: 'Made', to: (a) => valueWords(a.sku) },
  'WizardTemplate·create': { label: 'Preset saved for', to: (a) => valueWords(a.places) },
  'PriceSale·make': { label: 'Sale made', to: (a) => [valueWords(a.first), valueWords(a.last)].filter(Boolean).join(' – ') || null },
}
/** Steps that read as words alone: what their line keeps are numbers for the machine ("Failed: 0", "Pieces: 1 line"). */
const WHOLE: Record<string, string> = {
  'Order·ship-to-edit': 'Address changed', 'Order·ship-to-revert': 'The address of the channel again',
  'PriceSale·end': 'Sale ended', 'PriceSale·undo-end': 'The sale goes on', 'PriceSale·put-back': 'Prices put back',
  'Return·check': 'Goods checked', 'Return·check-undo': 'Check taken back', 'Return·decision-undo': 'Answer taken back', 'Return·approve': 'Said yes', 'Return·swap': 'Swap of the size', 'Return·swap-sent': 'The other size is sent', 'Return·swap-stop': 'Swap stopped', 'Return·swap-goes-on': 'The swap goes on', 'Return·refund-sum': 'Money went back on the order',
  'ReturnClaim·claim-undo': 'Claim taken back', 'Shipment·label-purchase-started': 'Label asked for', 'Customer·buyer.tax-data': 'Tax data changed',
}

const ACTIONS: Record<string, string> = {
  'soft-delete': 'Deleted', restore: 'Brought back', 'hard-delete': 'Deleted for good', create: 'Made', delete: 'Deleted', 'order.wait': 'Waits', 'order.wait.end': 'Does not wait any more', update: 'Changed', 'done-by-hand': 'Done by hand',
}
export const actionWords = (action: string, entityType = ''): string => WHOLE[`${entityType}·${action}`] ?? ACTIONS[action] ?? fieldName(action.replace(/^[a-z]+(-[a-z]+)*\./, ''))
