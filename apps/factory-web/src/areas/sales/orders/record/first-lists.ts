/**
 * The word lists that the order's page draws when it opens: the list of orders brings them while the person still reads it (lib/next-page/BringNext.tsx). A
 * list missing here is asked for when it is drawn, one too many costs a few kilobytes.
 */
export const ORDER_FIRST_LISTS = [
  'orders', 'sales', 'lists', 'records', 'sales-orders-depth', 'production-supervisor', 'production-notes', 'order-shipments', 'order-record-flow', 'record-thread-head', 'order-message', 'chat-profile', 'chat-bridge',
  'approvals', 'labels-owed', 'production', 'sales-credit', 'planning-milestones', 'sales-quotes-depth', 'record-approvals', 'portal-waiting',
  // What its programs read by themselves (lib/i18n/program-lists.ts), those the list of orders has not.
  'order-price', 'change-log', 'order-claim', 'complaints', 'prices-followups', 'products', 'order-waits', 'order-lines',
] as const

/** What its other tabs draw with besides: brought when the page is quiet, so a tab opens at once, also when the network goes away meanwhile. */
export const ORDER_TAB_LISTS = [
  'lines-grid', 'files-cell', 'product-cell', 'production-work-orders', 'stock', 'today', 'ncr', 'order-teams', 'products-route', 'order-structures', 'production-baskets', 'warehouse-shipments-depth',
  'shipping-delivery', 'ship-ways', 'office-packages', 'record-thread-files', 'file-asks', 'vat-check', 'finance',
] as const
