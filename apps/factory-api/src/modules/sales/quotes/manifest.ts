import { defineManifest } from '../../../core/manifest'

/**
 * Quotes (B-W1-21; A2 SCR-030, SCR-034, SCR-035; SAL-143, SAL-172, SAL-184, SAL-203, SAL-268, GAP-001): office only (a
 * floor, portal or link session is refused by audience; the customer's accept link is B-W1-24's). A quote belongs to a
 * company and a customer, so the handlers check each quote with can() and filter the list with scopeWhere() (`record`).
 * Deciding an approval is its own permission (quotes.approve), apart from editing. Sending (B-W1-24) is quotes.send.
 * The customer's accept link (B-W1-24): the `link` audience of a QUOTE_ACCEPT link, its action's permission, scope
 * `record` (the link's one quote; command() refuses any other record).
 */
export const manifest = defineManifest({
  'GET /sales/quotes': { audiences: ['office'], permission: 'quotes.view', scope: 'record' },
  'GET /sales/quotes/:quoteId': { audiences: ['office'], permission: 'quotes.view', scope: 'record' },
  // B-SA-011: the small pictures of a page of quotes (scopeWhere like the list in one query; each file with files.read).
  'POST /sales/quotes/pictures': { audiences: ['office'], permission: 'quotes.view', scope: 'record' },
  'POST /sales/quotes': { audiences: ['office'], permission: 'quotes.manage', scope: 'record' },
  'PATCH /sales/quotes/:quoteId': { audiences: ['office'], permission: 'quotes.manage', scope: 'record' },
  'POST /sales/quotes/:quoteId/lines': { audiences: ['office'], permission: 'quotes.manage', scope: 'record' },
  'PATCH /sales/quotes/:quoteId/lines/:lineId': { audiences: ['office'], permission: 'quotes.manage', scope: 'record' },
  'DELETE /sales/quotes/:quoteId/lines/:lineId': { audiences: ['office'], permission: 'quotes.manage', scope: 'record' },
  // B-W2b-358 (MM1:01, SAL-276): made-to-measure units (the handler also checks sales.measurements.view over the customer).
  'POST /sales/quotes/:quoteId/lines/made-to-measure': { audiences: ['office'], permission: 'quotes.manage', scope: 'record' },
  'PATCH /sales/quotes/:quoteId/lines/:lineId/made-to-measure': { audiences: ['office'], permission: 'quotes.manage', scope: 'record' },
  'POST /sales/quotes/:quoteId/lines/:lineId/out-of-chart': { audiences: ['office'], permission: 'quotes.manage', scope: 'record' },
  'GET /sales/quotes/:quoteId/made-to-measure': { audiences: ['office'], permission: 'quotes.view', scope: 'record' },
  // The handler also checks costing.rates.manage over the quote's company and the cost grain.
  'PUT /sales/quotes/:quoteId/costs/:styleId': { audiences: ['office'], permission: 'quotes.manage', scope: 'record' },
  'POST /sales/quotes/:quoteId/recompute': { audiences: ['office'], permission: 'quotes.manage', scope: 'record' },
  'POST /sales/quotes/:quoteId/approval': { audiences: ['office'], permission: 'quotes.manage', scope: 'record' },
  'POST /sales/quotes/:quoteId/approval/approve': { audiences: ['office'], permission: 'quotes.approve', scope: 'record' },
  'POST /sales/quotes/:quoteId/approval/reject': { audiences: ['office'], permission: 'quotes.approve', scope: 'record' },
  'POST /sales/quotes/:quoteId/reopen': { audiences: ['office'], permission: 'quotes.manage', scope: 'record' },
  'POST /sales/quotes/:quoteId/cancel': { audiences: ['office'], permission: 'quotes.manage', scope: 'record' },
  // B-W1-24: send, a new link, a new version, the versions with their documents and evidence.
  'GET /sales/quotes/:quoteId/send-check': { audiences: ['office'], permission: 'quotes.view', scope: 'record' },
  'POST /sales/quotes/:quoteId/send': { audiences: ['office'], permission: 'quotes.send', scope: 'record' },
  'POST /sales/quotes/:quoteId/send-link': { audiences: ['office'], permission: 'quotes.send', scope: 'record' },
  // The customer's answer, written down (their-answer.ts): the handler also asks to see prices, and orders.manage for a yes.
  'GET /sales/quotes/:quoteId/their-answer': { audiences: ['office'], permission: 'quotes.send', scope: 'record' },
  'POST /sales/quotes/:quoteId/their-answer': { audiences: ['office'], permission: 'quotes.send', scope: 'record' },
  'POST /sales/quotes/:quoteId/revise': { audiences: ['office'], permission: 'quotes.manage', scope: 'record' },
  // B-W2a-30 (SAL-155): a new quote copied from this one (quotes.view on it; quotes.manage for the customer it is for).
  'POST /sales/quotes/:quoteId/duplicate': { audiences: ['office'], permission: 'quotes.manage', scope: 'record' },
  'GET /sales/quotes/:quoteId/versions': { audiences: ['office'], permission: 'quotes.view', scope: 'record' },
  // B-W1-21 part 2 (the screens): the approvals queue (Home › Approvals), the next number (New quote), the PDF before send.
  'GET /sales/quote-approvals': { audiences: ['office'], permission: 'quotes.view', scope: 'record' },
  'GET /sales/quote-numbers/next': { audiences: ['office'], permission: 'quotes.manage', scope: 'record' },
  'GET /sales/quotes/:quoteId/preview': { audiences: ['office'], permission: 'quotes.view', scope: 'record' },
  // The customer's one-off link (QUOTE_ACCEPT).
  'GET /link/quote': { audiences: ['link'], permission: 'links.open', scope: 'record' },
  'GET /link/quote/document': { audiences: ['link'], permission: 'links.open', scope: 'record' },
  'POST /link/quote/accept': { audiences: ['link'], permission: 'links.accept', scope: 'record' },
  'POST /link/quote/decline': { audiences: ['link'], permission: 'links.decline', scope: 'record' },
  'POST /link/quote/new-link': { audiences: ['link'], permission: 'links.open', scope: 'record' },
  // The sales settings: the quote rules of a company or of the tenant.
  'GET /sales/settings': { audiences: ['office'], permission: 'quotes.view', scope: 'record' },
  'PUT /sales/settings': { audiences: ['office'], permission: 'sales.settings.manage', scope: 'record' },
  // B-W2b-F38: the reminder switches (quote reminder, fitting reminder) of a company or of the tenant.
  'PUT /sales/settings/reminders': { audiences: ['office'], permission: 'sales.settings.manage', scope: 'record' },
})
