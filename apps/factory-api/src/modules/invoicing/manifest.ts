import { defineManifest, SIGNED_IN } from '../../core/manifest'

/**
 * Invoices (B-W1-28; A2 SCR-080, SCR-081; FIN-054, FIN-057, FIN-061, FIN-066, FIN-085): office only (a floor, portal or
 * link session is refused by audience). An invoice belongs to a company and a customer, so the handlers check each record
 * with can() and filter the lists with scopeWhere() (`record`). Issuing also asks a fresh step-up (invoices.issue).
 */
export const manifest = defineManifest({
  'GET /invoicing/invoices': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'GET /invoicing/invoices/:invoiceId': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'GET /invoicing/invoices/:invoiceId/checks': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  // The record's DDTs, deductions, credit notes, payments and its orders' deposits (SCR-081; related.ts).
  'GET /invoicing/invoices/:invoiceId/related': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'POST /invoicing/invoices': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'POST /invoicing/invoices/deposit-draft': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'PATCH /invoicing/invoices/:invoiceId': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'PUT /invoicing/invoices/:invoiceId/lines': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'DELETE /invoicing/invoices/:invoiceId': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'POST /invoicing/invoices/:invoiceId/issue': { audiences: ['office'], permission: 'invoices.issue', scope: 'record' },
  'POST /invoicing/invoices/:invoiceId/files': { audiences: ['office'], permission: 'invoices.issue', scope: 'record' },
  // SDI (B-W1-50; handlers in ./sdi): the status, the send (step-up), the correction of a rejected invoice (step-up).
  'GET /invoicing/invoices/:invoiceId/sdi': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'POST /invoicing/invoices/:invoiceId/sdi/send': { audiences: ['office'], permission: 'invoices.issue', scope: 'record' },
  'PUT /invoicing/invoices/:invoiceId/sdi/correction': { audiences: ['office'], permission: 'invoices.issue', scope: 'record' },
  // Invoices of shipped goods (B-W1-51; handlers in ./from-shipment, ./credit-note): drafts are invoices.manage, they are
  // issued and sent by the routes above (invoices.issue + step-up); a credit note has no permission of its own.
  'GET /invoicing/shipped-not-invoiced': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'POST /invoicing/invoices/:invoiceId/normal-now': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'POST /invoicing/invoices/from-ddts': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  // B-TH-062 (threads plan TH-4): what invoicing chosen orders' shipped goods makes, for Finance only (a read; nothing made).
  'GET /invoicing/from-ddts/candidates': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  // B-W2b-GB02 (G148): the immediate invoice of a shipment without a DDT.
  'POST /invoicing/invoices/from-shipment': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'DELETE /invoicing/invoices/:invoiceId/deductions/:lineId': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'POST /invoicing/invoices/:invoiceId/credit-note': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'GET /invoicing/orders/:orderId/waits': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'GET /invoicing/orders/:orderId/vat': { audiences: ['office'], permission: 'orders.view', scope: 'record' },
  'GET /invoicing/orders/:orderId/settlement': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  // Invoicing every day (B-W2a-54; handlers in ./from-shipment/deferred.ts, ./milestones.ts): the deferred invoices due,
  // one TD24 of a customer's month, the invoice of a payment schedule step (its deposit's TD02). No permission of its own.
  'GET /invoicing/deferred': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'POST /invoicing/invoices/deferred': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'POST /invoicing/invoices/from-milestone': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  // Finance settings as invoicing reads them (SCR-083; settings.ts): per company the caller may see invoices of.
  'GET /invoicing/settings': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  // What waits, the papers by any number (invoices.view); the four numbers, each with the right of its own page (a buyer reads one of them).
  'GET /invoicing/to-invoice': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'GET /invoicing/work': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'POST /invoicing/invoices/sent-elsewhere': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'GET /invoicing/order-papers': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'GET /invoicing/numbers': { audiences: ['office'], permission: SIGNED_IN, scope: 'record' },
  // The presses that wait on the server (./presses): asked with the right of their act, taken back with the same one.
  'GET /invoicing/presses': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'POST /invoicing/presses/check': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'POST /invoicing/presses/invoices': { audiences: ['office'], permission: 'invoices.issue', scope: 'record' },
  'POST /invoicing/presses/reminders': { audiences: ['office'], permission: 'receivables.reminders.approve', scope: 'record' },
  'POST /invoicing/presses/undo': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'POST /invoicing/presses/:pressId/undo': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'GET /invoicing/invoices/:invoiceId/mail': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'POST /invoicing/invoices/:invoiceId/mail': { audiences: ['office'], permission: 'email.send', scope: 'record' },
  'POST /invoicing/invoices/:invoiceId/paper-link': { audiences: ['office'], permission: 'email.send', scope: 'record' },
  'GET /invoicing/settings/topics': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  // B-W2a-61 (FIN-070; handlers in ./credit-note/from-return.ts): a customer return's credit notes, and their drafts from
  // its decided lines (issued by the routes above, invoices.issue + step-up). No permission of their own.
  'GET /invoicing/returns/:returnId/credit-notes': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'POST /invoicing/returns/:returnId/credit-notes': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  // B-W2b-392 (FIN-100, FIN-101, FIN-107; handlers in ./tax-codes, ./intent, ./stamp-duty): reads are invoices.view; the codes,
  // declarations and quarters invoices.tax.manage; a switch and the accountant's confirmation invoices.tax.switch (step-up);
  // naming a declaration on a draft invoices.manage. can() on the company (a declaration and an invoice also on the customer).
  'GET /invoicing/tax-codes': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'POST /invoicing/tax-codes': { audiences: ['office'], permission: 'invoices.tax.manage', scope: 'record' },
  'PATCH /invoicing/tax-codes/:taxCodeId': { audiences: ['office'], permission: 'invoices.tax.manage', scope: 'record' },
  'POST /invoicing/tax-codes/:taxCodeId/versions': { audiences: ['office'], permission: 'invoices.tax.manage', scope: 'record' },
  'POST /invoicing/tax-codes/:taxCodeId/archive': { audiences: ['office'], permission: 'invoices.tax.manage', scope: 'record' },
  'DELETE /invoicing/tax-codes/:taxCodeId': { audiences: ['office'], permission: 'invoices.tax.manage', scope: 'record' },
  'POST /invoicing/tax-codes/:taxCodeId/confirm': { audiences: ['office'], permission: 'invoices.tax.switch', scope: 'record' },
  'GET /invoicing/tax/settings': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'PUT /invoicing/tax/settings/:companyId': { audiences: ['office'], permission: 'invoices.tax.switch', scope: 'record' },
  'GET /invoicing/invoices/:invoiceId/tax': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'PUT /invoicing/invoices/:invoiceId/declaration-of-intent': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'GET /invoicing/declarations-of-intent': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'GET /invoicing/declarations-of-intent/:declarationId': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'POST /invoicing/declarations-of-intent': { audiences: ['office'], permission: 'invoices.tax.manage', scope: 'record' },
  'POST /invoicing/declarations-of-intent/:declarationId/check': { audiences: ['office'], permission: 'invoices.tax.manage', scope: 'record' },
  'POST /invoicing/declarations-of-intent/:declarationId/revoke': { audiences: ['office'], permission: 'invoices.tax.manage', scope: 'record' },
  'GET /invoicing/stamp-duty/quarters': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'POST /invoicing/stamp-duty/quarters/recount': { audiences: ['office'], permission: 'invoices.tax.manage', scope: 'record' },
  'POST /invoicing/stamp-duty/quarters/:quarterId/paid': { audiences: ['office'], permission: 'invoices.tax.manage', scope: 'record' },
  // B-W2b-396 (FIN-063, FIN-068, FIN-080; VI1:01-03; handlers in ./language-currency, ./runs, ./cancellation,
  // ./from-shipment/fees.ts): reads are invoices.view; drafts, a draft's language and rate, the runs' previews, a fee's
  // credit and a cancelled order's credit notes invoices.manage; a run's issue invoices.issue (step-up); the company's
  // deposit rules invoices.depositRules.manage. can() on the company (and the customer of each invoice or order).
  // An invoice's paper and its look (./look.ts): seeing it is invoices.view, writing on a draft's paper invoices.manage.
  'GET /invoicing/paper-frame': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'GET /invoicing/papers': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'GET /invoicing/invoices/:invoiceId/paper': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'GET /invoicing/invoices/:invoiceId/paper-preview': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'PUT /invoicing/invoices/:invoiceId/paper-words': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'POST /invoicing/invoices/:invoiceId/look': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'PUT /invoicing/invoices/:invoiceId/look': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'DELETE /invoicing/invoices/:invoiceId/look': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'GET /invoicing/invoices/:invoiceId/language-currency': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'PUT /invoicing/invoices/:invoiceId/language': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'PUT /invoicing/invoices/:invoiceId/rate': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'GET /invoicing/runs': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'GET /invoicing/runs/candidates': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'GET /invoicing/runs/:runId': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'POST /invoicing/runs': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'PUT /invoicing/runs/:runId/customers': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'POST /invoicing/runs/:runId/issue': { audiences: ['office'], permission: 'invoices.issue', scope: 'record' },
  'DELETE /invoicing/runs/:runId': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'GET /invoicing/deposit-rules': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'POST /invoicing/deposit-rules': { audiences: ['office'], permission: 'invoices.depositRules.manage', scope: 'record' },
  'PATCH /invoicing/deposit-rules/:ruleId': { audiences: ['office'], permission: 'invoices.depositRules.manage', scope: 'record' },
  'POST /invoicing/deposit-rules/:ruleId/archive': { audiences: ['office'], permission: 'invoices.depositRules.manage', scope: 'record' },
  'GET /invoicing/orders/:orderId/deposit-cancellation': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'POST /invoicing/orders/:orderId/deposit-cancellation': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'POST /invoicing/orders/:orderId/fees/invoice': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'POST /invoicing/invoices/from-sample-round': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'POST /invoicing/fee-lines/:lineId/credit': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  // B-W2b-401 (FIN-071, FIN-073, FIN-095, FIN-096, FIN-097; handlers in ./test-mode, ./archive-copy, ./self-invoices,
  // ./debit-notes): reads are invoices.view; leaving or re-entering test mode and the simulated answer invoices.testMode.manage
  // (step-up); the step's switch (self-invoices, debit notes, the VAT time limit) B-W2b-392's invoices.tax.switch (step-up);
  // making our copies invoices.issue (as "make the files"); a self-invoice (with payables.view and money.cost) and a debit note
  // invoices.manage, both issued and sent by the invoice routes. can() on the company (and the supplier or customer).
  'GET /invoicing/e-invoicing/settings': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'PUT /invoicing/e-invoicing/settings/:companyId': { audiences: ['office'], permission: 'invoices.testMode.manage', scope: 'record' },
  'PUT /invoicing/e-invoicing/settings/:companyId/rules': { audiences: ['office'], permission: 'invoices.tax.switch', scope: 'record' },
  'GET /invoicing/e-invoicing/copies': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'POST /invoicing/e-invoicing/copies/:companyId/make': { audiences: ['office'], permission: 'invoices.issue', scope: 'record' },
  'GET /invoicing/invoices/:invoiceId/copies': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'GET /invoicing/self-invoices': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'GET /invoicing/self-invoices/candidates': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'GET /invoicing/self-invoices/needs/:supplierInvoiceId': { audiences: ['office'], permission: 'payables.view', scope: 'record' },
  'POST /invoicing/self-invoices/needs/:supplierInvoiceId/customs': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'POST /invoicing/self-invoices/made-by': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'GET /invoicing/self-invoices/:selfInvoiceId': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'POST /invoicing/self-invoices': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'POST /invoicing/self-invoices/:selfInvoiceId/cancel': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'POST /invoicing/invoices/:invoiceId/debit-note': { audiences: ['office'], permission: 'invoices.manage', scope: 'record' },
  'GET /invoicing/invoices/:invoiceId/debit-notes': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
  'GET /invoicing/invoices/:invoiceId/vat-time-limit': { audiences: ['office'], permission: 'invoices.view', scope: 'record' },
})
