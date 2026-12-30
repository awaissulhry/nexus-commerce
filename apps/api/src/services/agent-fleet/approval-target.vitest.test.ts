/**
 * Approvals grid — the target resolver (approval-target.ts): what a request is about, where, and its before → after
 * lines in plain words, from the preview a tool stores (shapes copied from each tool's own handler) and the ids of its
 * arguments. Pure: no database.
 */
import { describe, expect, it, vi } from 'vitest'

// The tool registry is imported (every change tool is resolved below); no queue connection is opened for it.
vi.mock('../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null,
  searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, agentPlanQueue: null,
  addJobSafely: vi.fn(async () => ({ enqueued: false })),
}))
import { listTools } from '../agents/tool-registry.js'
import {
  channelOf,
  coordinateOf,
  fieldLabel,
  marketOf,
  money,
  NEXUS_RECORD_TOOLS,
  plainValue,
  productRefsOf,
  resolveRequest,
  stepChangesOf,
  type TargetContext,
} from './approval-target.js'
import { previewWithoutAddress } from '../agents/address-records.js'

const products = new Map<string, { id: string; sku: string; name: string }>()
for (const p of [
  { id: 'prod-gale', sku: 'XR-GLOVE-M', name: 'Gale glove M' },
  { id: 'prod-helm', sku: 'XR-HELM-L', name: 'Helm L' },
  { id: 'prod-jkt', sku: 'XR-JKT-S', name: 'Jacket S' },
]) {
  products.set(p.id, p)
  products.set(p.sku, p)
}
const ctx: TargetContext = { masterCurrency: 'EUR', products }

interface Case {
  tool: string
  args: Record<string, unknown>
  preview: Record<string, unknown> | null
  target: Record<string, unknown> | null
  channel?: string | null
  market?: string | null
  first?: { label: string; from: string | null; to: string | null } | null
  changeCount?: number
  summary?: string | null
}

const CASES: Case[] = [
  {
    tool: 'set-price',
    args: { productId: 'prod-gale', price: 44.9 },
    preview: { action: 'set-price', sku: 'XR-GLOVE-M', scope: 'master', changes: { 'base price': { from: 49.9, to: 44.9 } }, deltaPct: -10 },
    target: { kind: 'product', id: 'prod-gale', sku: 'XR-GLOVE-M', name: 'Gale glove M', count: 1, href: '/products/prod-gale/edit' },
    first: { label: 'Base price', from: '€49.90', to: '€44.90' },
    changeCount: 1,
  },
  {
    tool: 'bulk-price-change',
    args: { products: ['XR-GLOVE-M', 'XR-HELM-L', 'XR-JKT-S'], operation: 'percent', value: 5 },
    preview: {
      action: 'bulk-price-change',
      effect: 'Master price raised by 5 % on 3 products. 2 listings that follow the master price are sent to their marketplace after a hold of 30 seconds.',
      change: { operation: 'percent', value: 5, currency: 'EUR' },
      changes: { 'XR-GLOVE-M base price': { from: 100, to: 105 }, 'XR-HELM-L base price': { from: 60, to: 63 } },
      moreProducts: 1,
      totals: { products: 3, changing: 3, alreadyAtPrice: 0, listingsSent: 2 },
    },
    target: { kind: 'product', sku: 'XR-GLOVE-M', name: 'Gale glove M', count: 3, href: '/products/prod-gale/edit' },
    first: { label: 'XR-GLOVE-M · Base price', from: '€100.00', to: '€105.00' },
    changeCount: 3,
    summary: 'Master price raised by 5 % on 3 products. 2 listings that follow the master price are sent to their marketplace after a hold of 30 seconds.',
  },
  {
    tool: 'apply-content',
    args: { productId: 'prod-jkt', title: 'Jacket S, new' },
    preview: { action: 'apply-content', productId: 'prod-jkt', changes: { title: { from: 'Jacket S', to: 'Jacket S, new' }, bulletPoints: { from: [], to: ['Warm', 'Dry'] } } },
    target: { kind: 'product', id: 'prod-jkt', sku: 'XR-JKT-S', name: 'Jacket S', count: 1 },
    first: { label: 'Title', from: 'Jacket S', to: 'Jacket S, new' },
    changeCount: 2,
  },
  {
    tool: 'set-stock',
    args: { items: [{ productId: 'prod-helm', location: 'IT-MAIN', quantity: 5 }] },
    preview: {
      action: 'set-stock',
      effect: 'On-hand set on 1 row: 2 units up, 0 down.',
      changes: [{ sku: 'XR-HELM-L', name: 'Helm L', location: 'IT-MAIN', locationName: 'Main', from: 3, to: 5, delta: 2, reserved: 0 }],
      totals: { rows: 1, unchanged: 0, unitsUp: 2, unitsDown: 0 },
    },
    target: { kind: 'product', id: 'prod-helm', sku: 'XR-HELM-L', name: 'Helm L', count: 1 },
    channel: null,
    market: null,
    first: { label: 'XR-HELM-L · IT-MAIN', from: '3', to: '5' },
    changeCount: 1,
  },
  {
    tool: 'set-listing-stock',
    args: { productId: 'prod-helm', action: 'set', quantity: 4, targets: [{ rowId: 'prod-helm', coordinateKey: 'EBAY:IT' }] },
    preview: {
      action: 'set-listing-stock',
      family: { productId: 'prod-helm', sku: 'XR-HELM-L' },
      verb: 'set-quantity',
      changes: [{ rowId: 'prod-helm', sku: 'XR-HELM-L', coordinateKey: 'EBAY:IT', cell: 'syncQty', from: 2, to: 4, fromLabel: 'Pinned 2', toLabel: 'Pinned 4' }],
    },
    target: { kind: 'product', id: 'prod-helm', sku: 'XR-HELM-L', count: 1 },
    channel: 'EBAY',
    market: 'IT',
    // The SKU and the market have their own places (Product, Where): the line says only what changes.
    first: { label: 'Quantity', from: 'Pinned 2', to: 'Pinned 4' },
  },
  {
    // A variation's listing: the preview names the family's PARENT too; the request is about the listing's own SKU.
    tool: 'set-listing-stock',
    args: { productId: 'prod-jkt', action: 'set-buffer', buffer: 2, targets: [{ rowId: 'prod-jkt', coordinateKey: 'EBAY:IT' }] },
    preview: {
      action: 'set-listing-stock',
      family: { productId: 'prod-jkt-parent', sku: 'XR-JKT' },
      verb: 'set-buffer',
      changes: [{ rowId: 'prod-jkt', sku: 'XR-JKT-S', coordinateKey: 'EBAY:IT', cell: 'syncBuffer', from: 0, to: 2, fromLabel: 'Buffer 0', toLabel: 'Buffer 2', note: 'Follow pushes 7' }],
    },
    target: { kind: 'product', id: 'prod-jkt', sku: 'XR-JKT-S', name: 'Jacket S', count: 1, href: '/products/prod-jkt/edit' },
    channel: 'EBAY',
    market: 'IT',
    first: { label: 'Buffer', from: 'Buffer 0', to: 'Buffer 2' },
    changeCount: 1,
  },
  {
    tool: 'set-listing-price',
    args: { productId: 'prod-helm', action: 'set', price: 99.75, targets: [{ rowId: 'prod-helm', coordinateKey: 'EBAY:IT' }, { rowId: 'prod-helm', coordinateKey: 'EBAY:DE' }] },
    preview: {
      action: 'set-listing-price',
      family: { productId: 'prod-helm', sku: 'XR-HELM-L' },
      changes: [
        { rowId: 'prod-helm', sku: 'XR-HELM-L', coordinateKey: 'EBAY:IT', cell: 'price', from: 105, to: 99.75, fromLabel: '€105.00', toLabel: '€99.75' },
        { rowId: 'prod-helm', sku: 'XR-HELM-L', coordinateKey: 'EBAY:DE', cell: 'price', from: 105, to: 99.75, fromLabel: '€105.00', toLabel: '€99.75' },
      ],
    },
    target: { kind: 'product', id: 'prod-helm', sku: 'XR-HELM-L', count: 1 },
    channel: 'EBAY',
    market: null, // two markets: no single one, so each line names its own
    first: { label: 'eBay IT · Price', from: '€105.00', to: '€99.75' },
    changeCount: 2,
  },
  {
    tool: 'set-listing-price',
    args: { productId: 'prod-helm', action: 'sale', sale: { price: 89, start: '2026-10-10', end: null }, targets: [{ rowId: 'prod-helm', coordinateKey: 'AMAZON:IT' }] },
    preview: {
      action: 'set-listing-price',
      family: { productId: 'prod-helm', sku: 'XR-HELM-L' },
      verb: 'sale',
      changes: [{ rowId: 'prod-helm', sku: 'XR-HELM-L', coordinateKey: 'AMAZON:IT', from: { value: null, start: null, end: null }, to: { value: 89, start: '2026-10-10', end: null }, version: 3 }],
    },
    target: { kind: 'product', sku: 'XR-HELM-L', name: 'Helm L' },
    channel: 'AMAZON',
    market: 'IT',
    first: { label: 'Sale price', from: 'No sale', to: '89.00 (from 2026-10-10)' },
  },
  {
    tool: 'bulk-listing-stock',
    args: { action: 'BUFFER', buffer: 1, listingIds: ['lst-1', 'lst-2'] },
    preview: {
      action: 'bulk-listing-stock',
      verb: 'BUFFER',
      summary: 'Buffer 2 rows (2 listings, 0 shared eBay variants).',
      cells: [
        { sku: 'XR-GLOVE-M', channel: 'EBAY', market: 'IT', account: null, kind: 'listing', from: 'Follow', to: 'Follow, buffer 1' },
        { sku: 'XR-GLOVE-M', channel: 'AMAZON', market: 'EU (DE, FR)', account: 'Xavia EU', kind: 'listing', from: 'Follow', to: 'Follow, buffer 1' },
      ],
      totals: { listings: 2, sharedVariants: 0, unchanged: 0, leftOut: 0 },
    },
    target: { kind: 'listing', sku: 'XR-GLOVE-M', name: 'Gale glove M', count: 2 },
    channel: null, // two channels
    market: null,
    first: { label: 'eBay IT · Stock sync', from: 'Follow', to: 'Follow, buffer 1' },
    changeCount: 2,
    summary: 'Buffer 2 rows (2 listings, 0 shared eBay variants).',
  },
  {
    tool: 'publish-listing',
    args: { productId: 'prod-jkt', channel: 'AMAZON', marketplace: 'IT', fields: ['title'] },
    preview: {
      action: 'publish-listing',
      productId: 'prod-jkt',
      sku: 'XR-JKT-S',
      destination: { channel: 'AMAZON', marketplace: 'IT', accountId: 'acc-1', accountLabel: 'Xavia IT' },
      publish: 're-publish',
      sendCount: 2,
      send: [
        { sku: 'XR-JKT-S', field: 'title', label: 'Title', status: 'changed', nexus: 'Jacket S, new', channel: 'Jacket S' },
        { sku: 'XR-JKT-S', field: 'bullets', label: 'Bullet points', status: 'changed', nexus: 'Warm; Dry', channel: 'Warm' },
      ],
    },
    target: { kind: 'product', id: 'prod-jkt', sku: 'XR-JKT-S', name: 'Jacket S', href: '/products/prod-jkt/edit' },
    channel: 'AMAZON',
    market: 'IT',
    first: { label: 'Title', from: 'Jacket S', to: 'Jacket S, new' },
    changeCount: 2,
  },
  {
    tool: 'set-target-bid',
    args: { targetId: 'ctarget000000000000000001', proposedBidCents: 84 },
    preview: {
      action: 'set-target-bid',
      target: { id: 'ctarget000000000000000001', expression: 'giacca moto', matchType: 'EXACT' },
      campaign: { id: 'camp-1', name: 'Giacche IT', marketplace: 'IT' },
      currency: 'EUR',
      currentBidCents: 31,
      proposedBidCents: 84,
      effect: 'Moves "giacca moto" from €0.31 to €0.84 in Giacche IT.',
    },
    target: { kind: 'ad-target', id: 'ctarget000000000000000001', name: '“giacca moto” (exact)', href: '/marketing/ads/campaigns/camp-1' },
    channel: 'AMAZON',
    market: 'IT',
    first: { label: 'Bid', from: '€0.31', to: '€0.84' },
  },
  {
    tool: 'set-target-bid',
    args: { targetId: 'ctarget000000000000000002', proposedBidCents: 50 },
    preview: { action: 'set-target-bid', target: { id: 'ctarget000000000000000002', expression: 'kask', matchType: 'PHRASE' }, campaign: { id: 'camp-uk', name: 'Helmets UK', marketplace: 'UK' }, currency: 'GBP', currentBidCents: 40, proposedBidCents: 60, effectiveBidCents: 50 },
    target: { kind: 'ad-target', name: '“kask” (phrase)' },
    market: 'UK',
    first: { label: 'Bid', from: '£0.40', to: '£0.50' }, // the bid that lands, after the campaign's clamps
  },
  {
    tool: 'create-negative-keyword',
    args: { externalCampaignId: '218394170642485', keywordText: 'cheap', matchType: 'NEGATIVE_EXACT', scope: 'adGroup' },
    preview: {
      action: 'create-negative-keyword',
      term: 'cheap',
      matchType: 'NEGATIVE_EXACT',
      scope: 'adGroup',
      campaign: { id: 'camp-1', name: 'Giacche IT', marketplace: 'IT' },
      adGroup: { id: 'ag-1', name: 'Giacche', externalAdGroupId: '1' },
      currency: 'EUR',
    },
    target: { kind: 'campaign', id: 'camp-1', name: 'Giacche IT › Giacche', href: '/marketing/ads/campaigns/camp-1' },
    channel: 'AMAZON',
    market: 'IT',
    first: { label: 'Negative keyword (exact)', from: null, to: '“cheap”' },
  },
  {
    tool: 'send-customer-message',
    args: { orderId: 'order-1', template: 'shipping-delay' },
    preview: {
      action: 'send-customer-message',
      order: { id: 'order-1', channel: 'EBAY', marketplace: 'IT', channelOrderId: '12-34567-89012' },
      to: { firstName: 'Marco', city: 'Rimini', country: 'IT', email: null },
      subject: 'Il tuo ordine è in ritardo',
      body: 'Ciao Marco, il tuo ordine partirà domani.',
      mode: 'live',
    },
    target: { kind: 'order', id: 'order-1', name: 'Order 12-34567-89012', count: 1, href: '/orders/order-1' },
    channel: 'EBAY',
    market: 'IT',
    first: { label: 'Message', from: null, to: 'Il tuo ordine è in ritardo' },
    changeCount: 2, // the subject and the text: two lines of one message
  },
  {
    tool: 'answer-buyer',
    args: { chatId: 'chat-1', seenMessageId: 'm-1', text: 'Ja, die Größe ist da.', english: 'Yes, the size is here.' },
    preview: {
      action: 'answer-buyer', chatId: 'chat-1', orderId: 'order-1', summary: 'Answers the buyer in the eBay chat of order 12-34567-89012, in German. It cannot be taken back.',
      order: { id: 'order-1', channel: 'EBAY', marketplace: 'DE', channelOrderId: '12-34567-89012', status: 'PROCESSING' }, channel: 'EBAY', marketplace: 'DE', mode: 'live: it goes to the buyer',
      text: 'Ja, die Größe ist da.', english: 'Yes, the size is here.', warnings: ['The buyer did not write in this chat yet: this is a first message.'],
    },
    target: { kind: 'other', id: 'chat-1', name: 'The chat of order 12-34567-89012', count: 1, href: '/messages?view=all&chat=chat-1' },
    channel: 'EBAY',
    market: 'DE',
    first: { label: 'Answer', from: null, to: 'Ja, die Größe ist da.' },
    changeCount: 3, // the words, the same in English, and what the person must know
  },
  {
    tool: 'save-answer-draft',
    args: { chatId: 'chat-2', text: 'Ciao, arriva domani.' },
    preview: { action: 'save-answer-draft', chatId: 'chat-2', orderId: null, order: null, channel: 'INSTAGRAM', marketplace: null, before: { text: 'Ciao.', english: 'Hello.' }, text: 'Ciao, arriva domani.', english: 'Hello, it comes tomorrow.' },
    target: { kind: 'other', id: 'chat-2', name: 'A chat with a buyer on Instagram', href: '/messages?view=all&chat=chat-2' },
    channel: null, // the queue's own marks know the four shops only: the name says the channel
    market: null,
    first: { label: 'Draft', from: 'Ciao.', to: 'Ciao, arriva domani.' },
    changeCount: 2,
  },
  {
    tool: 'message-buyers',
    args: { orderIds: ['order-1', 'order-2'], texts: { it: 'Parte domani.' }, english: 'It leaves tomorrow.' },
    preview: {
      action: 'message-buyers', orderIds: ['order-1', 'order-2'], texts: { it: 'Parte domani.' }, english: 'It leaves tomorrow.', totals: { orders: 2, goes: 1, staysOut: 1 },
      lines: [{ orderId: 'order-1', order: '1001', channel: 'SHOPIFY', market: 'IT', goes: true }, { orderId: 'order-2', order: '1002', channel: 'SHOPIFY', market: 'IT', goes: false, why: 'This buyer wants no mails.' }],
    },
    target: { kind: 'other', id: null, name: 'Buyers of 1 order', href: '/messages?view=waiting' },
    channel: 'SHOPIFY',
    market: 'IT',
    first: { label: 'In Italian', from: null, to: 'Parte domani.' },
    changeCount: 4, // the message, the same in English, and a line for each order
  },
  {
    tool: 'decide-automatic-drafts',
    args: { action: 'send', drafts: ['run-1'] },
    preview: {
      action: 'send', summary: 'Sends the draft “Order received” to the buyer of order 12-34567-89012 on eBay.', order: { id: 'order-1', channel: 'EBAY', marketplace: 'DE', channelOrderId: '12-34567-89012' }, totals: { sent: 1, leftOut: 0 },
      drafts: [{ draftId: 'run-1', order: '12-34567-89012', orderId: 'order-1', chatId: 'chat-1', channel: 'EBAY', market: 'DE', message: 'Order received', text: 'Guten Tag [name], danke.', textEn: 'Hello [name], thank you.', goes: true }],
    },
    target: { kind: 'order', id: 'order-1', name: 'Order 12-34567-89012', count: 1, href: '/orders/order-1' },
    channel: 'EBAY',
    market: 'DE',
    first: { label: 'Order 12-34567-89012', from: null, to: 'Guten Tag [name], danke.' },
    changeCount: 2, // the words, and the same in English
  },
  {
    tool: 'run-automatic-messages',
    args: { action: 'by-itself', messages: ['r1'], perDay: 5 },
    preview: {
      action: 'by-itself', summary: 'Nexus sends “Order received” to buyers BY ITSELF.', changes: { 'Automatic messages': { from: 'drafts first', to: 'sends by itself' } }, perDay: 5, draftsAgain: ['After delivery'],
      messages: [{ id: 'r1', name: 'Order received', channels: ['eBay: goes out'], lastDrafts: [{ draftId: 'run-1', order: '1001', end: 'A person sent it as it is', text: 'Grazie.', textEn: 'Thank you.' }] }],
    },
    target: { kind: 'other', id: null, name: 'Automatic messages', href: '/messages/automatic' },
    channel: null,
    market: null,
    first: { label: 'Automatic messages', from: 'drafts first', to: 'sends by itself' },
    changeCount: 4, // the switch, the message with its channels, its last draft, the one that makes drafts again
  },
  {
    tool: 'issue-refund',
    args: { returnId: 'ret-1', amount: 25 },
    preview: {
      action: 'issue-refund',
      return: { id: 'ret-1', rmaNumber: 'RMA-7', status: 'RECEIVED', channel: 'EBAY' },
      order: { id: 'order-2', channel: 'EBAY', marketplace: 'DE', channelOrderId: '99-1' },
      refund: { amount: 25, currencyCode: 'EUR' },
      refundable: { paid: 80, refunded: 0, leftAfter: 55, currencyCode: 'EUR' },
    },
    target: { kind: 'order', id: 'order-2', name: 'Order 99-1 · return RMA-7', href: '/orders/order-2' },
    channel: 'EBAY',
    market: 'DE',
    first: { label: 'Refund', from: null, to: '€25.00' },
  },
  {
    tool: 'submit-change-plan',
    args: { title: 'Autumn prices', steps: 3 },
    preview: {
      action: 'submit-change-plan',
      title: 'Autumn prices',
      summary: '3 changes: 2 × Set master price, 1 × Apply product content. 2 of them reach a marketplace or a buyer.',
      kinds: [
        { tool: 'set-price', title: 'Set master price', count: 2, outbound: true, reversibility: 'full' },
        { tool: 'apply-content', title: 'Apply product content', count: 1, outbound: false, reversibility: 'full' },
      ],
      totals: { steps: 3, reachOutside: 2 },
    },
    target: null, // the service names a plan by its first step
    first: { label: 'Set master price', from: null, to: '2 changes' },
    changeCount: 2, // two kinds = two lines; the 3 steps are the plan's own count
    summary: 'Autumn prices — 3 changes: 2 × Set master price, 1 × Apply product content. 2 of them reach a marketplace or a buyer.',
  },
  {
    tool: 'set-alert-rule',
    args: { name: 'Sync errors', metric: 'errorRate', operator: 'gt', threshold: 5 },
    preview: { action: 'set-alert-rule', changes: { threshold: { from: 10, to: 5 } } },
    target: null, // a request about no product, listing, order or campaign
    channel: null,
    market: null,
    first: { label: 'Threshold', from: '10', to: '5' },
  },
  {
    tool: 'bulk-listing-price-change',
    args: { listingIds: ['lst-1', 'lst-2'], mode: 'percent', value: -5 },
    preview: {
      action: 'bulk-listing-price-change',
      summary: 'New prices on 2 listings: 0 up, 2 down or handed back.',
      changes: [
        { sku: 'XR-GLOVE-M', channel: 'EBAY', market: 'IT', currency: 'EUR', from: 50, to: 47.5, changePct: -5 },
        { sku: 'XR-GLOVE-M', channel: 'EBAY', market: 'UK', currency: 'GBP', from: 45, to: 42.75, changePct: -5 },
      ],
      totals: { listings: 2, unchanged: 0, up: 0, maxChangePct: 5, held: 0 },
    },
    target: { kind: 'listing', id: 'lst-1', sku: 'XR-GLOVE-M', name: 'Gale glove M', count: 2, href: '/listings?listing=lst-1' },
    channel: 'EBAY',
    market: null,
    first: { label: 'XR-GLOVE-M · eBay IT', from: '€50.00', to: '€47.50' },
    summary: 'New prices on 2 listings: 0 up, 2 down or handed back.',
  },
  {
    tool: 'update-order',
    args: { orderId: 'order-3', addTags: ['vip'] },
    preview: { action: 'update-order', order: { id: 'order-3', channel: 'SHOPIFY', channelOrderId: '#1001', status: 'PAID' }, changes: { tags: { from: [], to: ['vip'] } } },
    target: { kind: 'order', id: 'order-3', name: 'Order #1001', href: '/orders/order-3' },
    channel: 'SHOPIFY',
    first: { label: 'Tags', from: '(empty)', to: 'vip' },
  },
  {
    tool: 'close-listing',
    args: { listingIds: ['lst-9'] },
    preview: { action: 'close-listing', listings: [{ listingId: 'lst-9', sku: 'XR-JKT-S', channel: 'AMAZON', market: 'DE', does: 'amazon-offer' }] },
    target: { kind: 'listing', id: 'lst-9', sku: 'XR-JKT-S', name: 'Jacket S', href: '/listings?listing=lst-9' },
    channel: 'AMAZON',
    market: 'DE',
    first: { label: 'XR-JKT-S · Amazon DE', from: null, to: 'Paused' },
  },
  {
    tool: 'set-campaign-budget',
    args: { campaignId: 'camp-1', dailyBudgetCents: 1500 },
    preview: { action: 'set-campaign-budget', campaign: { id: 'camp-1', name: 'Giacche IT', marketplace: 'IT' }, currency: 'EUR', currentBudgetCents: 1000, proposedBudgetCents: 1500 },
    target: { kind: 'campaign', id: 'camp-1', name: 'Giacche IT', href: '/marketing/ads/campaigns/camp-1' },
    channel: 'AMAZON',
    market: 'IT',
    first: { label: 'Daily budget', from: '€10.00', to: '€15.00' },
  },
  {
    tool: 'set-ebay-campaign-budget',
    args: { ebayCampaignId: 'ebc-1', dailyBudgetCents: 500 },
    preview: { action: 'set-ebay-campaign-budget', campaign: { id: 'ebc-1', name: 'Caschi', marketplace: 'IT' }, currency: 'EUR', currentBudgetCents: 300, proposedBudgetCents: 500 },
    target: { kind: 'campaign', id: 'ebc-1', href: '/marketing/ads/ebay/campaigns/ebc-1' },
    channel: 'EBAY',
    market: 'IT',
    first: { label: 'Daily budget', from: '€3.00', to: '€5.00' },
  },
  // P2a — a Sponsored Display campaign Claude asks for: what it is, born paused, then its budget and what it advertises.
  {
    tool: 'create-ad-campaign',
    args: { adProduct: 'SD', market: 'IT', name: 'Test display', tactic: 'T00030', costType: 'vcpm', dailyBudgetCents: 2000 },
    preview: { action: 'create-ad-campaign', adProduct: 'SD', plan: { adProduct: 'SD', market: 'IT', name: 'Test display', tactic: 'T00030', costType: 'vcpm', currency: 'EUR', dailyBudgetCents: 2000, products: [{ sku: 'XR-JKT-S', productId: 'prod-jkt' }], adGroup: { name: 'g', targets: [{}, {}] } } },
    target: { kind: 'campaign' },
    channel: 'AMAZON',
    market: 'IT',
    first: { label: 'New campaign', from: null, to: 'Sponsored Display “Test display” · T00030 · vCPM · born paused' },
    changeCount: 3,
  },
  {
    tool: 'create-ad-group',
    args: { campaignId: 'camp-sd', name: 'Test group', defaultBidCents: 40 },
    preview: { action: 'create-ad-group', adProduct: 'SD', campaign: { id: 'camp-sd', name: 'Test display', marketplace: 'IT' }, currency: 'EUR', highestPlannedBidCents: 55, plan: { name: 'Test group', products: [{ sku: 'XR-JKT-S', productId: 'prod-jkt' }], targets: [{}, {}, {}] } },
    target: { kind: 'product', id: 'prod-jkt' },
    channel: 'AMAZON',
    market: 'IT',
    first: { label: 'New ad group', from: null, to: '“Test group” · Sponsored Display · 1 product ad · 3 targets' },
  },
]

describe('resolveRequest — table of tools', () => {
  it.each(CASES.map((c, i) => [`${c.tool} #${i}`, c] as const))('%s', (_name, c) => {
    const out = resolveRequest(c.tool, c.args, c.preview, ctx)
    if (c.target === null) expect(out.target).toBeNull()
    else expect(out.target).toMatchObject(c.target)
    if (c.channel !== undefined) expect(out.channel).toBe(c.channel)
    if (c.market !== undefined) expect(out.market).toBe(c.market)
    if (c.first !== undefined) expect(out.changes[0] ?? null).toEqual(c.first)
    if (c.changeCount !== undefined) expect(out.changeCount).toBe(c.changeCount)
    if (c.summary !== undefined) expect(out.summary).toBe(c.summary)
    // Never raw JSON in a line.
    for (const line of out.changes) for (const part of [line.label, line.from, line.to]) expect(part ?? '').not.toMatch(/^[[{]/)
  })
})

describe('resolveRequest — honesty', () => {
  it('a preview the viewer may not see gives no change line; the ids of the arguments still name the target', () => {
    const out = resolveRequest('set-price', { productId: 'prod-gale', price: 44.9 }, null, ctx)
    expect(out.changes).toEqual([])
    expect(out.summary).toBeNull()
    expect(out.target).toMatchObject({ kind: 'product', id: 'prod-gale', sku: 'XR-GLOVE-M', name: 'Gale glove M' })
  })

  it('an argument is never a change line: the price Claude typed is not shown when the preview is hidden', () => {
    const out = resolveRequest('set-price', { productId: 'prod-gale', price: 1 }, null, ctx)
    expect(JSON.stringify(out)).not.toContain('1.00')
  })

  it('a product the page did not look up keeps the id it has, and no name is invented', () => {
    const out = resolveRequest('set-price', { productId: 'unknown-id', price: 5 }, { changes: { 'base price': { from: 4, to: 5 } } }, { masterCurrency: 'EUR' })
    expect(out.target).toEqual({ kind: 'product', id: 'unknown-id', sku: null, name: null, count: 1, href: '/products/unknown-id/edit' })
  })

  it('money without a known currency is the bare amount; a master price carries the master currency', () => {
    const generic = resolveRequest('schedule-price-change', { productId: 'prod-gale' }, { changes: { 'base price': { from: 10, to: 9 } } }, { masterCurrency: 'CHF' })
    expect(generic.changes[0]).toMatchObject({ from: 'CHF 10.00', to: 'CHF 9.00' })
    const unknown = resolveRequest('set-promotion', {}, { changes: { 'sale price': { from: 10, to: 9 } } }, ctx)
    expect(unknown.changes[0]).toMatchObject({ from: '10.00', to: '9.00' })
  })

  it('an ad amount from before previews named a currency is in euros (the web card rule)', () => {
    const out = resolveRequest('set-target-bid', { targetId: 'x' }, { target: { id: 'x', expression: 'a' }, currentBidCents: 10, proposedBidCents: 20 }, ctx)
    expect(out.changes[0]).toEqual({ label: 'Bid', from: '€0.10', to: '€0.20' })
  })

  it('a bulk preview that keeps 20 lines counts the rest', () => {
    const changes = Object.fromEntries(Array.from({ length: 20 }, (_v, i) => [`SKU-${i} base price`, { from: 1, to: 2 }]))
    const out = resolveRequest('set-master-prices', { prices: [] }, { changes, moreProducts: 30, totals: { products: 50, changing: 50 } }, ctx)
    expect(out.changes).toHaveLength(20)
    expect(out.changeCount).toBe(50)
    expect(out.items[0]).toEqual({ sku: 'SKU-0', name: null, change: { label: 'Base price', from: '€1.00', to: '€2.00' } })
  })

  it('an ad request whose preview names nothing is named by the fleet labels, else by its id only', () => {
    const labelled = resolveRequest('set-target-bid', { targetId: 'ctarget000000000000000009' }, {}, {
      ...ctx,
      labels: { campaigns: {}, targets: { ctarget000000000000000009: { text: 'guanti', matchType: 'BROAD', campaignName: 'G', marketplace: 'IT' } } },
    })
    expect(labelled.target).toMatchObject({ kind: 'ad-target', name: '“guanti” (broad)' })
    const bare = resolveRequest('set-target-bid', { targetId: 'ctarget000000000000000009' }, {}, ctx)
    expect(bare.target).toMatchObject({ kind: 'ad-target', id: 'ctarget000000000000000009', name: null })
  })

  it('W1-4 — a change of the ads strategy: money in the market\'s currency, groups in words, the scope as its target', () => {
    const preview = {
      summary: 'Raises the market strategy for Amazon IT: 4 settings; it raises Highest bid (cents).',
      scope: { channel: 'AMAZON', market: 'IT', level: 'MARKET', scopeId: '*', label: 'IT market' },
      changes: [
        { field: 'maxBidCents', label: 'Highest bid (cents)', from: 150, to: 200, direction: 'raise' },
        { field: 'target', label: 'Target', from: null, to: { targetKind: 'ACOS', targetPct: 25 }, direction: 'lower' },
        { field: 'stop', label: 'Temporary stop', from: null, to: { stopMethod: 'LOW_BIDS', stopBidCents: null }, direction: 'same' },
        { field: 'targetAcosPct', label: "Campaign's own target ACoS (%)", campaignId: 'c1', campaign: 'Test helmets', from: 28, to: null, direction: 'lower' },
      ],
    }
    const out = resolveRequest('set-ads-strategy', {}, preview, ctx)
    expect(out.changes).toEqual([
      { label: 'Highest bid', from: '€1.50', to: '€2.00' },
      { label: 'Target', from: 'not set', to: 'ACoS 25%' },
      { label: 'Temporary stop', from: 'not set', to: 'low bids at the 2-cent floor' },
      { label: 'Own target ACoS · Test helmets', from: '28%', to: 'not set' },
    ])
    expect(out.summary).toBe('Raises the market strategy for Amazon IT: 4 settings; it raises Highest bid.')
    expect(out).toMatchObject({ channel: 'AMAZON', market: 'IT', target: { kind: 'other', name: 'Ads strategy · IT market', href: '/marketing/ads/settings?tab=limits&open=IT' } })
    // A market Amazon's limits table does not know: cents, never a guessed currency.
    const elsewhere = resolveRequest('set-ads-strategy', {}, { ...preview, scope: { ...preview.scope, market: 'ZZ', label: 'ZZ market' } }, ctx)
    expect(elsewhere.changes[0]).toEqual({ label: 'Highest bid', from: '150 cents', to: '200 cents' })
  })

  it('HMCP — a harvest asked through any name lists EVERY write of its change set: the keyword, each source negative, each funnel block', () => {
    const steps = [{ kind: 'keyword' }, { kind: 'sourceNegative' }, { kind: 'sourceNegative' }, { kind: 'funnelNegative' }]
    const changes = [
      { label: '"test jacket" · Exact (Test exact)', fromLabel: 'none', toLabel: 'exact keyword' },
      { label: '"test jacket" · Auto (Test auto)', fromLabel: 'none', toLabel: 'negative exact' },
      { label: '"test jacket" · Phrase (Test phrase)', fromLabel: 'none', toLabel: 'negative exact' },
      { label: '"test jacket" · Broad (Test broad)', fromLabel: 'none', toLabel: 'negative exact' },
    ]
    const engine = { engine: 'apply-harvest', markets: ['IT'], steps, changes, query: 'test jacket', suggestedBidCents: 40, destination: { id: 'c1', name: 'Test exact', marketplace: 'IT' }, destinationAdGroup: { id: 'g1', name: 'Exact' } }
    for (const tool of ['graduate-keyword', 'harvest-search-term', 'apply-harvest']) {
      const out = resolveRequest(tool, {}, { ...engine, action: tool }, ctx)
      expect(out, tool).toMatchObject({ channel: 'AMAZON', market: 'IT', changeCount: 4 })
      expect(out.changes, tool).toEqual(changes.map((c) => ({ label: c.label, from: null, to: c.toLabel })))
    }
    // A graduation from before the engine keeps its one line.
    const old = resolveRequest('graduate-keyword', {}, { query: 'test jacket', suggestedBidCents: 40, currency: 'EUR', destination: { id: 'c1', name: 'Test exact', marketplace: 'IT' } }, ctx)
    expect(old.changes).toEqual([{ label: 'New exact keyword', from: null, to: '“test jacket” at €0.40' }])
  })

  it('PB-6c — a term\'s own campaign (op hero): the card names the term, the product and the market', () => {
    const preview = { op: 'hero', market: 'IT', currency: 'EUR', term: 'test cape', product: { productId: 'p-hero', sku: 'TEST-HERO-1' }, campaigns: [{ slot: 'hero:test cape' }], dailyBudgetCents: 150 }
    const out = resolveRequest('apply-ads-playbook', { op: 'hero', market: 'IT', sku: 'TEST-HERO-1', term: 'test cape' }, preview, ctx)
    expect(out).toMatchObject({ channel: 'AMAZON', market: 'IT', target: { kind: 'product', id: 'p-hero', sku: 'TEST-HERO-1' } })
    expect(out.changes).toEqual([
      { label: 'Own campaign for', from: null, to: '“test cape” · TEST-HERO-1 · Amazon IT' },
      { label: 'Builds', from: null, to: '1 campaign, one exact keyword, at the 2-cent floor, off the allowlist' },
      { label: 'Daily budget', from: null, to: '€1.50' },
    ])
  })
})

describe('review requests', () => {
  it('many at once: how many buyers, who stays out and why, our mail with its English', () => {
    const read = resolveRequest('request-reviews', { orderIds: ['o1', 'o2', 'o3'] }, {
      summary: 'Ask 2 buyers for a review now.', orders: [{ orderId: 'o1', order: '1001', channel: 'SHOPIFY', market: null }, { orderId: 'o2', order: '1002', channel: 'SHOPIFY', market: null }],
      leftOut: [{ orderId: 'o3', order: '1003', why: 'A return is open — no review is asked for.' }],
      texts: [{ language: 'Italian', subject: 'Oggetto', text: 'Testo', inEnglish: 'Text' }], warnings: ['It cannot be taken back.'],
    }, ctx)
    expect(read).toMatchObject({ channel: 'SHOPIFY', summary: 'Ask 2 buyers for a review now.', target: { kind: 'order', count: 2 } })
    expect(read.changes).toEqual([
      { label: 'Left out · 1003', from: null, to: 'A return is open — no review is asked for.' },
      { label: 'Our mail in Italian', from: null, to: 'Oggetto\n\nTesto\n\nIn English: Text' },
      { label: 'Know this', from: null, to: 'It cannot be taken back.' },
      { label: 'Orders', from: null, to: '1001, 1002' },
    ])
  })

  it('a rule names itself and leads to its page; the pause and the days lead to Reviews › Requests', () => {
    const rule = resolveRequest('set-review-requests', {}, { action: 'change-rule', rule: { id: 'r1', name: 'Shop' }, changes: { State: { from: 'off', to: 'on' } }, warnings: ['Nexus writes to these buyers by itself.'] }, ctx)
    expect(rule).toMatchObject({ target: { kind: 'rule', name: 'Shop', href: '/marketing/reviews/requests/rules/r1' } })
    expect(rule.changes.map((c) => c.to)).toEqual(['on', 'Nexus writes to these buyers by itself.'])
    expect(resolveRequest('set-review-requests', {}, { action: 'go-on' }, ctx).target).toMatchObject({ name: 'Reviews › Requests', href: '/marketing/reviews/requests' })
    expect(resolveRequest('set-review-requests', {}, { action: 'set-days' }, ctx).target).toMatchObject({ href: '/marketing/reviews/requests/timing' })
  })
})

describe('a sale', () => {
  it('what to know stands first, then each price now → in the sale, what stays out and why, and what is kept only when the reader may see money', () => {
    const preview = {
      action: 'make', summary: 'Makes the sale “March”: 20 % off, 21 prices of 2 products on Shopify, 3 Mar to 5 Mar.', warnings: ['1 price goes out under a floor or at a loss: T-LOW on Shopify: This price does not cover all costs and 15 %.'],
      changes: { 'T-JKT-M on Shopify': { from: '€100.00', to: '€80.00 beside €100.00 crossed out (20 % off)' } }, morePrices: 20, staysOut: [{ price: 'T-WALL on Shopify', why: 'It is under the lowest price of this product.' }],
      lowInDetail: ['T-LOW on Shopify: You lose €3.20 for each piece.'], youKeep: ['T-JKT-M on Shopify: €24.10 (30 %)'],
    }
    const read = resolveRequest('set-price-sale', { action: 'make' }, preview, ctx)
    expect(read).toMatchObject({ channel: 'SHOPIFY', summary: preview.summary, changeCount: 21, target: { kind: 'other', id: null, name: 'Pricing › Sales and offers', href: '/pricing/sales' } })
    expect(read.changes).toEqual([
      { label: 'Know this', from: null, to: preview.warnings[0] }, { label: 'Low price', from: null, to: preview.lowInDetail[0] }, { label: 'T-JKT-M on Shopify', from: '€100.00', to: '€80.00 beside €100.00 crossed out (20 % off)' },
      { label: 'And', from: null, to: '20 more prices' }, { label: 'Stays out: T-WALL on Shopify', from: null, to: 'It is under the lowest price of this product.' }, { label: 'You keep', from: null, to: preview.youKeep[0] },
    ])
    const { lowInDetail: _low, youKeep: _keep, ...plain } = preview
    expect(JSON.stringify(resolveRequest('set-price-sale', {}, plain, ctx))).not.toMatch(/You lose|You keep|24\.10/)
    // Two channels: no single one is named.
    expect(resolveRequest('set-price-sale', {}, { ...plain, changes: { ...preview.changes, 'T-JKT-M on Amazon Italy': { from: '€100.00', to: '€80.00' } } }, ctx).channel).toBeNull()
  })
})

describe('a discount code of the Shopify store', () => {
  const preview = {
    action: 'create', store: 'Test store', currency: 'EUR', code: 'ESTATE10', summary: 'Code ESTATE10: 10 % off everything, 1 Jan to 15 Jan, once per buyer.',
    changes: { 'New discount code': { to: 'ESTATE10' }, 'A buyer gets': { to: '10 % off everything' } },
    examples: [{ product: 'Test jacket, Black', sku: 'TEST-JACKET-M', price: '€100.00', inTheSale: '€80.00 until 5 Jan', withTheCode: '€72.00' }],
    leaves: { underFloor: 1, words: ['With this code 1 product of 2 stands under its floor price.'] }, worksTogetherWith: ['Code POSTA: free shipping to every country, from 1 Dec on, with no last day.'], warnings: ['It has no last day: it works until somebody ends it.'],
  }
  it('says the code, what a buyer gets, real prices, and what to know; no id and no code word', () => {
    const read = resolveRequest('set-shop-discount', { action: 'create' }, preview, ctx)
    expect(read).toMatchObject({ channel: 'SHOPIFY', summary: preview.summary, target: { kind: 'other', id: null, name: 'Discount code ESTATE10' } })
    expect(read.changes).toEqual([
      { label: 'New discount code', from: null, to: 'ESTATE10' },
      { label: 'A buyer gets', from: null, to: '10 % off everything' },
      { label: 'With the code: Test jacket, Black', from: '€100.00, in the sale €80.00 until 5 Jan', to: '€72.00' },
      { label: 'What it leaves', from: null, to: 'With this code 1 product of 2 stands under its floor price.' },
      { label: 'A buyer can use it together with', from: null, to: 'Code POSTA: free shipping to every country, from 1 Dec on, with no last day.' },
      { label: 'Know this', from: null, to: 'It has no last day: it works until somebody ends it.' },
    ])
  })
  it('without the right to see margins the line about them is not there', () => {
    const { leaves: _hidden, ...seen } = preview
    expect(resolveRequest('set-shop-discount', {}, seen, ctx).changes.map((c) => c.label)).not.toContain('What it leaves')
  })
})

describe('changes that wait for the Shopify store', () => {
  const line = (sku: string, goes = true) => ({ productId: `id-${sku}`, sku, name: `Test ${sku}`, goes, revision: 'r', lines: [] })
  it('one product: each line from → to under its own name, the texts in English, what to know; no id and no code word', () => {
    const read = resolveRequest('send-shopify-changes', { products: ['ONE'] }, {
      action: 'send', store: 'Test store', accountId: 'acc-1', asked: ['id-ONE'], revision: 'abc', summary: 'Sends 2 changes of ONE to the Shopify store Test store: Title, Sales channels. Buyers see them at once.',
      changes: { 'Title (Italian)': { from: 'Giacca', to: 'Giacca nuova' }, 'Sales channels': { from: 'Online Store', to: 'Online Store, Shop' } }, inEnglish: 'New jacket', totals: { products: 1, changes: 2 }, warnings: ['ONE: description stays in Nexus.'], products: [line('ONE')],
    }, ctx)
    expect(read).toMatchObject({ channel: 'SHOPIFY', summary: 'Sends 2 changes of ONE to the Shopify store Test store: Title, Sales channels. Buyers see them at once.', target: { kind: 'product', sku: 'ONE', name: 'Test ONE', count: 1 } })
    expect(read.changes).toEqual([
      { label: 'Title (Italian)', from: 'Giacca', to: 'Giacca nuova' }, { label: 'Sales channels', from: 'Online Store', to: 'Online Store, Shop' },
      { label: 'The texts in English', from: null, to: 'New jacket' }, { label: 'Know this', from: null, to: 'ONE: description stays in Nexus.' },
    ])
    expect(JSON.stringify([read.summary, read.changes])).not.toMatch(/acc-1|id-ONE|abc/)
  })
  it('what must be read stands first, in the order of the tool: the database keeps the names of an object in an order of its own', () => {
    const changes = { Vendor: { from: 'A', to: 'B' }, 'A-1: Price': { from: '100.00', to: '1.00' }, 'Link in Description (Italian)': { from: null, to: '“here”: https://a.example' }, 'Description (Italian)': { from: 'x', to: 'y' } }
    const read = resolveRequest('send-shopify-changes', {}, { action: 'send', changes, order: ['A-1: Price', 'Link in Description (Italian)', 'Vendor', 'Description (Italian)'], moreChanges: ['Care (Italian)'], totals: { products: 1, changes: 4 }, products: [line('ONE')] }, ctx)
    expect(read.changes.map((c) => c.label)).toEqual(['A-1: Price', 'Link in Description (Italian)', 'Vendor', 'Description (Italian)', 'And'])
    // A line that the order forgot still stands there.
    expect(resolveRequest('send-shopify-changes', {}, { action: 'send', changes, order: ['Vendor'], products: [line('ONE')] }, ctx).changes).toHaveLength(4)
  })
  it('several products: how many go, and why one stays out', () => {
    const read = resolveRequest('send-shopify-changes', {}, { action: 'send', summary: 'x', changes: { 'ONE · Test ONE': { from: null, to: 'Vendor: A → B' }, 'TWO (stays out)': { from: null, to: 'nothing of it waits' } }, totals: { products: 1, changes: 1, staysOut: 1 }, products: [line('ONE'), line('TWO', false)] }, ctx)
    expect(read).toMatchObject({ target: { kind: 'other', name: '1 product of the Shopify store' }, changes: [{ label: 'ONE · Test ONE', to: 'Vendor: A → B' }, { label: 'TWO (stays out)', to: 'nothing of it waits' }] })
  })
})

describe('a collection of the Shopify store', () => {
  it('says which one, every part from → to, the English and what to know; no number and no code word', () => {
    const preview = {
      action: 'change', summary: 'Change the collection “Estate”: title.', collection: { id: '501', title: 'Estate' }, changes: { Title: { from: 'Estate', to: 'Estate calda' }, 'Sales channels': { from: 'none', to: 'Online Store' } },
      englishMeaning: 'Hot summer', productsNow: 'These rules fit 2 products now: One, Two.', webAddress: 'https://shop.example/collections/estate', warnings: ['Its web address stays the same.'], basis: 'x1',
    }
    const read = resolveRequest('set-shop-collection', { action: 'change' }, preview, ctx)
    expect(read).toMatchObject({ channel: 'SHOPIFY', summary: preview.summary, target: { kind: 'other', id: null, name: 'Collection “Estate”' } })
    expect(read.changes).toEqual([
      { label: 'Title', from: 'Estate', to: 'Estate calda' }, { label: 'Sales channels', from: 'none', to: 'Online Store' }, { label: 'In English', from: null, to: 'Hot summer' },
      { label: 'Products now', from: null, to: 'These rules fit 2 products now: One, Two.' }, { label: 'Its page', from: null, to: 'https://shop.example/collections/estate' }, { label: 'Know this', from: null, to: 'Its web address stays the same.' },
    ])
  })
})

describe('another address for an order, and a public reply (round 37)', () => {
  const order = { id: 'o1', channel: 'SHOPIFY', marketplace: null, channelOrderId: '#1001' }
  const asked = { does: 'new-address', summary: 'Order #1001: the parcel goes to another address. New: street and town.', order, changes: [{ field: 'Street', to: 'Neuweg 22' }, { field: 'Town', to: 'Newburg' }, { field: 'Company', to: null }], warnings: ['Only Nexus changes: …'], note: 'x', basis: 'abc123' }
  it('where the parcel goes, whole, in one line (a step of a plan shows three); then what to know; no mark, no code word', () => {
    const read = resolveRequest('set-order-address', { orderId: 'o1' }, asked, ctx)
    expect(read).toMatchObject({ channel: 'SHOPIFY', summary: asked.summary, target: { kind: 'order', id: 'o1', name: 'Order #1001', href: '/orders/o1' } })
    expect(read.changes).toEqual([{ label: 'Goes to', from: null, to: 'Street: Neuweg 22 · Town: Newburg · Company: none' }, { label: 'Know this', from: null, to: 'Only Nexus changes: …' }])
    expect(stepChangesOf('set-order-address', asked, ctx).changes[0].to).toContain('Neuweg 22')
  })
  it('when the request is over: which parts, no value; back to the shop: which address, no value', () => {
    expect(resolveRequest('set-order-address', { orderId: 'o1' }, previewWithoutAddress('set-order-address', asked), ctx).changes[0]).toEqual({ label: 'New', from: null, to: 'Street, Town, Company' })
    expect(resolveRequest('set-order-address', { orderId: 'o1' }, { ...asked, does: 'shop-address' }, ctx).changes[0]).toEqual({ label: 'Address', from: 'Typed in Nexus', to: 'The one of the shop’s own order' })
  })
  it('a public reply: our words, the English, what stands there; it leads to the review', () => {
    const read = resolveRequest('reply-to-review', { reviewId: 'r1' }, { summary: 'A public reply …', review: { id: 'r1', channel: 'SHOPIFY', marketplace: null, rating: 2, buyerWrote: 'Arrived late' }, reply: 'Grazie', english: 'Thank you', warnings: ['Look there first.'] }, ctx)
    expect(read.target).toMatchObject({ name: 'A 2-star review in the shop', href: '/marketing/reviews/inbox?period=all&review=r1' })
    expect(read.changes).toEqual([{ label: 'Public reply', from: null, to: 'Grazie' }, { label: 'In English', from: null, to: 'Thank you' }, { label: 'The review', from: null, to: 'Arrived late' }, { label: 'Know this', from: null, to: 'Look there first.' }])
  })
})

describe('Where — a change to Nexus’s own record', () => {
  it('master prices, warehouse stock and photos are made in Nexus, even when the listings that follow them are sent on', () => {
    for (const tool of ['set-price', 'set-master-prices', 'bulk-price-change', 'schedule-price-change', 'set-stock']) {
      expect(resolveRequest(tool, { productId: 'prod-gale' }, {}, ctx).nexusRecord, tool).toBe(true)
    }
    // A listing's own price or stock, a publish, an ad bid: made on the channel, not in Nexus.
    for (const tool of ['set-listing-price', 'set-listing-stock', 'publish-listing', 'set-target-bid']) {
      expect(resolveRequest(tool, {}, {}, ctx).nexusRecord, tool).toBe(false)
    }
  })

  it('every kind named as Nexus’s own record is a registered change tool', () => {
    const changeTools = new Set(listTools().filter((tool) => !tool.readOnly).map((tool) => tool.name))
    for (const name of NEXUS_RECORD_TOOLS) expect(changeTools.has(name), name).toBe(true)
  })

  it('a change plan is made in Nexus only when every kind in it is', () => {
    const plan = (kinds: Array<{ tool: string; outbound: boolean }>) =>
      resolveRequest('submit-change-plan', {}, { action: 'submit-change-plan', kinds: kinds.map((k) => ({ ...k, title: k.tool, count: 1 })), totals: { steps: kinds.length } }, ctx).nexusRecord
    expect(plan([{ tool: 'set-price', outbound: true }, { tool: 'apply-content', outbound: false }])).toBe(true)
    expect(plan([{ tool: 'set-price', outbound: true }, { tool: 'set-listing-price', outbound: true }])).toBe(false)
    expect(plan([])).toBe(false)
  })
})

describe('the lines stand in the order in which the tool said them', () => {
  it('🔴 the database keeps the names of an object in an order of its own; `order` brings the right one back', () => {
    const changes = { Days: { to: 'to 19 Jan' }, 'A buyer gets': { to: '5 % off everything' }, 'New discount code': { to: 'GENNAIO5' } }
    const labels = (tool: string, preview: Record<string, unknown>) => resolveRequest(tool, {}, preview, ctx).changes.map((c) => c.label)
    expect(labels('set-shop-discount', { code: 'GENNAIO5', changes, order: ['New discount code', 'A buyer gets', 'Days'] })).toEqual(['New discount code', 'A buyer gets', 'Days'])
    expect(labels('set-shop-collection', { collection: { title: 'Estate' }, changes, order: ['A buyer gets'] })).toEqual(['A buyer gets', 'Days', 'New discount code'])
    // An older request has no order; a name that is not there makes no line.
    expect(labels('set-price-sale', { changes: { 'B on Shopify': { from: '€2.00', to: '€1.00' } }, order: ['A on Shopify'] })).toEqual(['B on Shopify'])
    expect(labels('send-shopify-changes', { changes, products: [], order: ['Days', 'New discount code', 'A buyer gets'] })).toEqual(['Days', 'New discount code', 'A buyer gets'])
  })
})

describe('🔴 no request stands on the card without a word', () => {
  const lines = (tool: string, preview: Record<string, unknown>) => resolveRequest(tool, {}, preview, ctx).changes.map((c) => `${c.label}: ${c.from ?? ''} → ${c.to ?? ''}`)

  it('a new master price on a later day, and one that is taken back', () => {
    const change = { sku: 'A-1', name: 'Jacket', masterPriceNow: 100, newPrice: 1, adjustPercent: null, wouldBe: 1, changePercent: -99, at: '2027-01-05T08:00:00.000Z', daysAhead: 6, currency: 'EUR' }
    expect(lines('schedule-price-change', { action: 'create', change, bounds: { min: null, max: null }, listingsFollowingMaster: 4, applies: 'It runs at that time.' })).toEqual([
      'Base price from 5 Jan 2027, 09:00: €100.00 → €1.00', 'It moves by:  → -99 %', 'Listings that follow it:  → 4', 'What happens:  → It runs at that time.',
    ])
    expect(lines('schedule-price-change', { action: 'cancel', change, applies: 'Cancelled now: it will not run.' })[0]).toBe('Planned price, 5 Jan 2027, 09:00: €1.00 → cancelled')
  })

  it('a price cut on eBay, and “buy more, pay less”', () => {
    const cut = resolveRequest('set-ebay-price-promotion', {}, { kind: 'markdown', live: true, dates: { start: '2027-01-05', end: '2027-01-09' }, discount: { type: 'PERCENTAGE', value: 20 }, listings: [{ sku: 'A-1', marketplace: 'IT', price: 100, markdownPrice: 80 }], totals: { listings: 1, products: 0 } }, ctx)
    expect(cut.changes).toEqual([{ label: 'Days', from: null, to: '5 Jan 2027 to 9 Jan 2027' }, { label: 'A-1 · eBay IT', from: '100.00', to: '80.00' }])
    expect(cut.channel).toBe('EBAY')
    expect(lines('set-ebay-price-promotion', { kind: 'volume', live: true, dates: { start: '2027-01-05', end: '2027-01-09' }, products: ['A-1', 'A-2'], tiers: [{ minQty: 2, percentOff: 10 }], marketplace: 'IT', name: 'V' })).toEqual(['Days:  → 5 Jan 2027 to 9 Jan 2027', 'From 2 pieces on:  → 10 % off each', 'For:  → A-1, A-2'])
  })

  it('a sale event, and its end; the costs of products, whole', () => {
    expect(lines('set-promotion', { action: 'create', promotion: { name: 'January', from: '2027-01-05', until: '2027-01-09', days: 5, channel: 'AMAZON', marketplace: 'IT', productType: null, discount: { action: 'PERCENT_OFF', value: 20 } }, scope: { listings: 10, onSale: 9, noSale: { SHOPIFY: '1 (not there)' } }, applies: 'Set by the clock.' }))
      .toEqual(['Discount:  → 20 % off', 'Days:  → 5 Jan 2027 to 9 Jan 2027', 'Where:  → Amazon IT', 'Listings on sale:  → 9 of 10', 'No sale on Shopify:  → 1 (not there)', 'What happens:  → Set by the clock.'])
    expect(lines('set-promotion', { action: 'end', promotion: { id: 'e1', name: 'January', from: '2027-01-05T00:00:00.000Z', until: '2027-01-09T00:00:00.000Z' }, scope: { salesToEnd: 9 }, applies: 'Ending runs now.' })).toEqual(['The sale event: on → ended now', 'Days:  → 5 Jan 2027 to 9 Jan 2027', 'Sales that end:  → 9', 'What happens:  → Ending runs now.'])
    const costs = Array.from({ length: 60 }, (_, i) => ({ sku: `A-${i}`, costPriceBefore: 10, costPrice: i === 59 ? 0.1 : 9, changePercent: -10 }))
    const all = resolveRequest('set-product-costs', {}, { action: 'set-costs', costs, totals: { products: 60 } }, ctx)
    expect([all.changes.length, all.changes[59], all.changeCount]).toEqual([60, { label: 'A-59 · Cost', from: '€10.00', to: '€0.10' }, 60])
    expect(lines('set-product-costs', { action: 'copy-landed-cost', landed: [{ sku: 'A-1', landedCostCentsBefore: null, landedCostCents: 1234, currencyCode: 'EUR' }], totals: { products: 1 } })).toEqual(['A-1 · Landed cost:  → €12.34'])
  })

  it('a tool this file does not know: the facts of its preview, never its inner marks; with a sentence or a line of its own nothing is added', () => {
    expect(lines('some-new-tool', { action: 'go', basis: 'abc', revision: 'r1', sku: 'A-1', newPrice: 1, where: { market: 'IT', listingId: 'l1' }, warnings: [] })).toEqual(['SKU:  → A-1', 'New price:  → 1', 'Where: Market:  → IT', 'Where: Listing id:  → l1'])
    expect(lines('some-new-tool', { summary: 'It does one thing.', newPrice: 1 })).toEqual([])
    expect(resolveRequest('some-new-tool', {}, null, ctx).changes).toEqual([])
    expect(stepChangesOf('some-new-tool', { summary: 'It does one thing.', newPrice: 1 }, ctx)).toEqual({ changes: [], changeCount: 0, summary: 'It does one thing.' })
  })

  it('prices of many products: each one, the biggest move first', () => {
    const changes = { 'A-1 base price': { from: 100, to: 95 }, 'B-1 base price': { from: 100, to: 1 } }
    expect(lines('set-master-prices', { changes, order: ['B-1 base price', 'A-1 base price'], totals: { products: 2, changing: 2 } })).toEqual(['B-1 · Base price: €100.00 → €1.00', 'A-1 · Base price: €100.00 → €95.00'])
  })
})

describe('stepChangesOf — a plan step in the grid’s words', () => {
  it('a master-price step reads in the master currency, as a single request does', () => {
    const preview = { action: 'set-price', sku: 'XR-GLOVE-M', scope: 'master', changes: { 'base price': { from: 154, to: 149 } } }
    expect(stepChangesOf('set-price', preview, ctx)).toEqual({ changes: [{ label: 'Base price', from: '€154.00', to: '€149.00' }], changeCount: 1, summary: null })
    expect(stepChangesOf('set-price', preview, ctx).changes[0]).toEqual(resolveRequest('set-price', {}, preview, ctx).changes[0])
  })

  it('a step whose preview is hidden has no lines; a long step keeps every line, up to the end it is given, and counts the rest', () => {
    expect(stepChangesOf('set-price', null, ctx)).toEqual({ changes: [], changeCount: 0, summary: null })
    const many = Object.fromEntries(Array.from({ length: 5 }, (_v, i) => [`field${i}`, { from: i, to: i + 1 }]))
    const out = stepChangesOf('apply-content', { changes: many }, ctx)
    expect(out.changes).toHaveLength(5)
    expect(out.changeCount).toBe(5)
    expect(stepChangesOf('apply-content', { changes: many }, ctx, 3)).toMatchObject({ changes: [{}, {}, {}], changeCount: 5 })
  })
})

describe('the small readers', () => {
  it('money, values, fields, channels, markets, coordinates', () => {
    expect(money(49.9, 'EUR')).toBe('€49.90')
    expect(money(-2.5, 'GBP')).toBe('−£2.50')
    expect(money(120, 'SEK')).toBe('SEK 120.00')
    expect(money(3, null)).toBe('3.00')
    expect(plainValue(['a', 'b', 'c', 'd'])).toBe('a, b, c and 1 more')
    expect(plainValue({ status: 'PAID', deliveredAt: null })).toBe('status: PAID, deliveredAt: (empty)')
    expect(plainValue(true)).toBe('yes')
    expect(fieldLabel('bulletPoints')).toBe('Bullet points')
    expect(fieldLabel('base price')).toBe('Base price')
    expect(fieldLabel('SKU')).toBe('SKU')
    expect(fieldLabel('listingsSent')).toBe('Listings sent')
    expect(channelOf('ebay')).toBe('EBAY')
    expect(channelOf('WOOCOMMERCE')).toBeNull()
    expect(marketOf('it')).toBe('IT')
    expect(marketOf('DEFAULT')).toBeNull()
    expect(marketOf('APJ6JRA9NG5V4')).toBeNull()
    expect(coordinateOf('EBAY:IT#alias-1')).toEqual({ channel: 'EBAY', market: 'IT' })
    expect(coordinateOf('AMAZON:EU')).toEqual({ channel: 'AMAZON', market: 'EU' })
  })

  it('productRefsOf names the first product, and every item for the drawer', () => {
    expect(productRefsOf('set-price', { productId: 'p1' }, { sku: 'S1' })).toEqual(['p1', 'S1'])
    expect(productRefsOf('bulk-price-change', { products: ['a', 'b', 'c'] }, null)).toEqual(['a'])
    expect(productRefsOf('set-stock', { items: [] }, { changes: [{ sku: 'A' }, { sku: 'B' }] }, true)).toEqual(['A', 'B'])
    // A Matrix request names the listing's own SKU (looked up), besides the family's parent.
    expect(productRefsOf('set-listing-stock', { productId: 'child' }, { family: { productId: 'parent', sku: 'P' }, changes: [{ rowId: 'child', sku: 'P-S' }] }))
      .toEqual(['parent', 'child', 'P', 'P-S'])
    expect(productRefsOf('bulk-listing-stock', { listingIds: ['l1'] }, { cells: [{ sku: 'C-1' }] })).toEqual(['C-1'])
  })
})

describe('every registered change tool', () => {
  const changeTools = listTools().filter((tool) => !tool.readOnly)

  it('resolves without throwing for empty, odd and missing previews', () => {
    for (const tool of changeTools) {
      for (const preview of [null, {}, { changes: 'x', totals: 3, campaign: 'y', order: [], plan: 1 }]) {
        expect(() => resolveRequest(tool.name, {}, preview, ctx), tool.name).not.toThrow()
      }
    }
  })

  it('most change tools name a target from the ids of their arguments alone', () => {
    // A value for every id-like argument the tool takes, as Claude would send it.
    const ID_KEYS = /^(productId|productIds|products|items|prices|costs|listingId|listingIds|extraListingId|targetId|campaignId|ebayCampaignId|externalCampaignId|sourceExternalCampaignId|orderId|orderIds|purchaseOrderId|shipmentId|shipmentIds|shipments|customerId|supplierId|ruleId|priceRuleId|opsRuleId)$/
    const named = changeTools.filter((tool) => {
      const keys = Object.keys((tool.input as unknown as { shape?: Record<string, unknown> }).shape ?? {}).filter((k) => ID_KEYS.test(k))
      if (!keys.length) return false
      const args = Object.fromEntries(keys.map((k) => [k, /Ids$|^products$/.test(k) ? ['id-1'] : /^(items|prices|costs|shipments)$/.test(k) ? [{ productId: 'id-1', product: 'id-1', listingId: 'id-1', shipmentId: 'id-1' }] : 'id-1']))
      return resolveRequest(tool.name, args, null, ctx).target !== null
    })
    // Recorded for the report (docs/approvals-grid/reports/A-api-read.md): how far the arguments alone name a target.
    expect(named.length).toBeGreaterThanOrEqual(60)
  })
})
