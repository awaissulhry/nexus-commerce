import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { requireStepUp } from '../../../platform/auth/office/account'
import { AUTH_RATE_LIMITS, officeAuthOf } from '../../../platform/auth/sessions/office-auth'
import { answerQuote, askNewLink, linkQuoteDocument, openQuote } from './accept'
import { approve, askApproval, reject, reopen } from './approval'
import {
  addLineContract,
  approveContract,
  askApprovalContract,
  cancelContract,
  createQuoteContract,
  editLineContract,
  getQuoteContract,
  getSettingsContract,
  listQuotesContract,
  recomputeContract,
  setCostContract,
  rejectContract,
  removeLineContract,
  reopenContract,
  acceptLinkQuoteContract,
  approvalsContract,
  linkDocumentContract,
  nextNumberContract,
  previewContract,
  declineLinkQuoteContract,
  newLinkQuoteContract,
  openLinkQuoteContract,
  readTheirAnswerContract,
  reviseContract,
  duplicateQuoteContract,
  sendCheckContract,
  sendContract,
  sendLinkContract,
  versionsContract,
  saveSettingsContract,
  updateQuoteContract,
  writeTheirAnswerContract,
} from './contract'
import { addLine, editLine, recompute, removeLine, setCost } from './lines'
import { manifest } from './manifest'
import { cancelQuote, createQuote, getQuote, listQuotes, updateQuote } from './quotes'
import { reviseQuote, sendCheck, sendNewLink, sendQuote } from './send'
import { readTheirAnswer, writeTheirAnswer } from './their-answer'
import { duplicateQuote } from './duplicate'
import { getSalesSettings, saveSalesSettings } from './settings'
// B-W2b-F38: the reminder switches.
import { saveReminderSwitchesContract } from './contract'
import { saveReminderSwitches } from './settings'
import { listVersions } from './versions'
import { listQuoteApprovals, nextQuoteNumber } from './approvals'
import { inlineDisposition, previewQuotePdf } from './preview'
// B-W2b-358 (MM1:01, SAL-276): a quote's made-to-measure units.
import { mtmLineContract, mtmLineEditContract, outOfChartContract, quoteUnitsContract } from '../mtm/contract'
import { addMadeToMeasureLine, editMadeToMeasureLine, outOfChart, quoteUnits } from './mtm-line'
// B-SA-011: the small pictures of a page of quotes in one read.
import { quotePicturesReadContract } from './contract'
import { recordPictures } from '../../product/images/small-pictures'

/**
 * Quotes, part 1 (B-W1-21): the list and the record, a new quote, its header and terms, its size-grid lines (each costed
 * from its style's cost sheet), a recompute, the approval (ask, approve, reject, reopen) and the cancellation. Sending,
 * the frozen version, its PDF, the accept link and the deposit request are B-W1-24 (below); the order is B-W1-25. And the
 * sales settings: the quote rules (margin floor, discount limit, default validity and deposit) of a company or the tenant.
 *
 * B-W1-24, office: GET …/send-check (what the send checks; the mail it writes), POST …/send (freeze, PDF, accept link,
 * mail), POST …/send-link (a new link), POST …/revise (a new DRAFT version), GET …/versions (the versions, their PDFs,
 * links, acceptance evidence and deposit request); cancel also withdraws a sent quote (with a reason). The customer's
 * link: GET /link/quote, POST /link/quote/accept | decline | new-link (rate limited like every link route).
 */
export default defineRoutes('sales.quotes', manifest, async (app) => {
  app.get('/sales/quotes', { schema: listQuotesContract }, async (request) => listQuotes(request, request.query))

  // B-SA-011: the small pictures of a page of quotes (the ids the reader may not see are left out).
  app.post('/sales/quotes/pictures', { schema: quotePicturesReadContract }, async (request) => recordPictures(request, 'quote', request.body.quoteIds))

  app.get('/sales/quotes/:quoteId', { schema: getQuoteContract }, async (request) => getQuote(request, request.params.quoteId))

  app.post('/sales/quotes', { schema: createQuoteContract }, async (request, reply) => reply.code(201).send(await createQuote(request, request.body, idempotencyKeyFrom(request))))

  app.patch('/sales/quotes/:quoteId', { schema: updateQuoteContract }, async (request) => updateQuote(request, request.params.quoteId, request.body, idempotencyKeyFrom(request)))

  app.post('/sales/quotes/:quoteId/lines', { schema: addLineContract }, async (request, reply) => reply.code(201).send(await addLine(request, request.params.quoteId, request.body, idempotencyKeyFrom(request))))

  app.patch('/sales/quotes/:quoteId/lines/:lineId', { schema: editLineContract }, async (request) => editLine(request, request.params.quoteId, request.params.lineId, request.body, idempotencyKeyFrom(request)))

  app.delete('/sales/quotes/:quoteId/lines/:lineId', { schema: removeLineContract }, async (request) => removeLine(request, request.params.quoteId, request.params.lineId, request.query, idempotencyKeyFrom(request)))
  // B-W2b-358 (MM1:01, SAL-276): made-to-measure units (./mtm-line.ts).
  app.post('/sales/quotes/:quoteId/lines/made-to-measure', { schema: mtmLineContract }, async (request, reply) => reply.code(201).send(await addMadeToMeasureLine(request, request.params.quoteId, request.body, idempotencyKeyFrom(request))))
  app.patch('/sales/quotes/:quoteId/lines/:lineId/made-to-measure', { schema: mtmLineEditContract }, async (request) => editMadeToMeasureLine(request, request.params.quoteId, request.params.lineId, request.body, idempotencyKeyFrom(request)))
  app.post('/sales/quotes/:quoteId/lines/:lineId/out-of-chart', { schema: outOfChartContract }, async (request, reply) => reply.code(201).send(await outOfChart(request, request.params.quoteId, request.params.lineId, request.body, idempotencyKeyFrom(request))))
  app.get('/sales/quotes/:quoteId/made-to-measure', { schema: quoteUnitsContract }, async (request) => quoteUnits(request, request.params.quoteId))

  app.put('/sales/quotes/:quoteId/costs/:styleId', { schema: setCostContract }, async (request) => setCost(request, request.params.quoteId, request.params.styleId, request.body, idempotencyKeyFrom(request)))
  app.post('/sales/quotes/:quoteId/recompute', { schema: recomputeContract }, async (request) => recompute(request, request.params.quoteId, request.body, idempotencyKeyFrom(request)))

  app.post('/sales/quotes/:quoteId/approval', { schema: askApprovalContract }, async (request) => askApproval(request, request.params.quoteId, request.body, idempotencyKeyFrom(request)))

  app.post('/sales/quotes/:quoteId/approval/approve', { schema: approveContract }, async (request) => approve(request, request.params.quoteId, request.body, idempotencyKeyFrom(request)))

  app.post('/sales/quotes/:quoteId/approval/reject', { schema: rejectContract }, async (request) => reject(request, request.params.quoteId, request.body, idempotencyKeyFrom(request)))

  app.post('/sales/quotes/:quoteId/reopen', { schema: reopenContract }, async (request) => reopen(request, request.params.quoteId, request.body, idempotencyKeyFrom(request)))

  app.post('/sales/quotes/:quoteId/cancel', { schema: cancelContract }, async (request) => cancelQuote(request, request.params.quoteId, request.body, idempotencyKeyFrom(request)))

  // B-W1-21 part 2: the approvals queue, the next number, the PDF before it is sent (shown inline; a new tab opens it).
  app.get('/sales/quote-approvals', { schema: approvalsContract }, async (request) => listQuoteApprovals(request, request.query))

  app.get('/sales/quote-numbers/next', { schema: nextNumberContract }, async (request) => nextQuoteNumber(request, request.query.companyId))

  app.get('/sales/quotes/:quoteId/preview', { schema: previewContract }, async (request, reply) => {
    const { pdf, fileName } = await previewQuotePdf(request, request.params.quoteId, request.query.language)
    return reply.type('application/pdf').header('content-disposition', inlineDisposition(fileName)).header('cache-control', 'no-store').send(pdf)
  })

  app.get('/sales/quotes/:quoteId/send-check', { schema: sendCheckContract }, async (request) => sendCheck(request, request.params.quoteId))

  app.post('/sales/quotes/:quoteId/send', { schema: sendContract }, async (request) => sendQuote(request, request.params.quoteId, request.body, idempotencyKeyFrom(request)))

  app.post('/sales/quotes/:quoteId/send-link', { schema: sendLinkContract }, async (request) => sendNewLink(request, request.params.quoteId, request.body, idempotencyKeyFrom(request)))

  app.get('/sales/quotes/:quoteId/their-answer', { schema: readTheirAnswerContract }, async (request) => readTheirAnswer(request, request.params.quoteId))

  app.post('/sales/quotes/:quoteId/their-answer', { schema: writeTheirAnswerContract }, async (request) => writeTheirAnswer(request, request.params.quoteId, request.body, idempotencyKeyFrom(request)))

  app.post('/sales/quotes/:quoteId/revise', { schema: reviseContract }, async (request) => reviseQuote(request, request.params.quoteId, request.body, idempotencyKeyFrom(request)))

  // B-W2a-30 (SAL-155): duplicate a quote.
  app.post('/sales/quotes/:quoteId/duplicate', { schema: duplicateQuoteContract }, async (request, reply) => reply.code(201).send(await duplicateQuote(request, request.params.quoteId, request.body, idempotencyKeyFrom(request))))

  app.get('/sales/quotes/:quoteId/versions', { schema: versionsContract }, async (request) => listVersions(request, request.params.quoteId))

  const linkUse = app.officeAuth?.rateLimits.linkUse ?? AUTH_RATE_LIMITS.linkUse
  const limited = { rateLimit: { max: linkUse.max, timeWindow: linkUse.timeWindowMs } }

  app.get('/link/quote', { schema: openLinkQuoteContract, config: limited }, async (request) => openQuote(request))

  app.get('/link/quote/document', { schema: linkDocumentContract, config: limited }, async (request, reply) => {
    const { pdf, fileName } = await linkQuoteDocument(request)
    return reply.type('application/pdf').header('content-disposition', inlineDisposition(fileName)).header('cache-control', 'no-store').send(pdf)
  })

  app.post('/link/quote/accept', { schema: acceptLinkQuoteContract, config: limited }, async (request) => answerQuote(request, 'accept', request.body))

  app.post('/link/quote/decline', { schema: declineLinkQuoteContract, config: limited }, async (request) => answerQuote(request, 'decline', request.body))

  app.post('/link/quote/new-link', { schema: newLinkQuoteContract, config: limited }, async (request) => askNewLink(request, request.body))

  app.get('/sales/settings', { schema: getSettingsContract }, async (request) => getSalesSettings(request, request.query))

  // B-W2b-16: raising an approval limit asks for a fresh step-up (checked in saveSalesSettings after the other checks).
  app.put('/sales/settings', { schema: saveSettingsContract }, async (request) => saveSalesSettings(request, request.body, idempotencyKeyFrom(request), () => requireStepUp(officeAuthOf(app), request)))
  // B-W2b-F38: the two automatic reminder mails, on or off, at the row's version (sales.settings.manage; no step-up, no grain).
  app.put('/sales/settings/reminders', { schema: saveReminderSwitchesContract }, async (request) => saveReminderSwitches(request, request.body, idempotencyKeyFrom(request)))
})
