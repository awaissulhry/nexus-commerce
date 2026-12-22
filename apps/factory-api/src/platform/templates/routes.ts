import { idempotencyKeyFrom } from '../../core/command'
import { defineRoutes } from '../../core/manifest'
import {
  contactLanguagesContract,
  createEmailTemplateContract,
  createReplyContract,
  deleteEmailTemplateContract,
  deleteReplyContract,
  fillReplyContract,
  getEmailTemplateContract,
  listEmailTemplatesContract,
  listRepliesContract,
  mailEventsContract,
  previewEmailTemplateContract,
  publishEmailTemplateContract,
  recipientLanguageContract,
  retireEmailTemplateContract,
  updateEmailTemplateContract,
  updateReplyContract,
  // B-TH-098 / B-TH-279
  fillMailEventContract,
} from './contract'
import { contactLanguages, recipientLanguage } from './language'
import { createEmailTemplate, deleteEmailTemplate, getEmailTemplate, listEmailTemplates, mailEvents, previewEmailTemplate, publishEmailTemplate, retireEmailTemplate, updateEmailTemplate } from './mail'
import { manifest } from './manifest'
import { officeOf } from './store'
import { createReply, deleteReply, fillReply, listReplies, updateReply, fillMailEvent } from './replies'

/**
 * Templates (B-W2b-422; PLT-131, PLT-232, COL-016): e-mail templates per event and language, saved replies, and the partner
 * contact's language. See mail.ts, replies.ts and language.ts; the code that prints and mails reads the versions in use through
 * active.ts. How a document looks and what words it adds is a look's (platform/documents/looks).
 */
export default defineRoutes('templates', manifest, async (app) => {
  app.get('/templates/mail/events', { schema: mailEventsContract }, async (request) => {
    officeOf(request)
    return mailEvents()
  })
  app.get('/templates/mail', { schema: listEmailTemplatesContract }, async (request) => listEmailTemplates(request, request.query))
  app.get('/templates/mail/:templateId', { schema: getEmailTemplateContract }, async (request) => getEmailTemplate(request, request.params.templateId))
  app.post('/templates/mail/:templateId/preview', { schema: previewEmailTemplateContract }, async (request) => previewEmailTemplate(request, request.params.templateId, request.body))
  app.post('/templates/mail', { schema: createEmailTemplateContract }, async (request, reply) => reply.code(201).send(await createEmailTemplate(request, request.body, idempotencyKeyFrom(request))))
  app.put('/templates/mail/:templateId', { schema: updateEmailTemplateContract }, async (request) => updateEmailTemplate(request, request.params.templateId, request.body, idempotencyKeyFrom(request)))
  app.post('/templates/mail/:templateId/publish', { schema: publishEmailTemplateContract }, async (request) => publishEmailTemplate(request, request.params.templateId, request.body, idempotencyKeyFrom(request)))
  app.post('/templates/mail/:templateId/retire', { schema: retireEmailTemplateContract }, async (request) => retireEmailTemplate(request, request.params.templateId, request.body, idempotencyKeyFrom(request)))
  app.delete('/templates/mail/:templateId', { schema: deleteEmailTemplateContract }, async (request) => deleteEmailTemplate(request, request.params.templateId, request.query.version, idempotencyKeyFrom(request)))

  app.get('/templates/replies', { schema: listRepliesContract }, async (request) => listReplies(request, request.query))
  app.post('/templates/replies', { schema: createReplyContract }, async (request, reply) => reply.code(201).send(await createReply(request, request.body, idempotencyKeyFrom(request))))
  app.put('/templates/replies/:replyId', { schema: updateReplyContract }, async (request) => updateReply(request, request.params.replyId, request.body, idempotencyKeyFrom(request)))
  app.delete('/templates/replies/:replyId', { schema: deleteReplyContract }, async (request) => deleteReply(request, request.params.replyId, request.query.version, idempotencyKeyFrom(request)))
  app.post('/templates/replies/:replyId/fill', { schema: fillReplyContract }, async (request) => fillReply(request, request.params.replyId, request.body))
  // ---- B-TH-098 / B-TH-279
  app.post('/templates/mail/events/:event/fill', { schema: fillMailEventContract }, async (request) => fillMailEvent(request, request.params.event, request.body, idempotencyKeyFrom(request)))

  app.get('/templates/language', { schema: recipientLanguageContract }, async (request) => recipientLanguage(request, request.query))
  app.get('/templates/languages/contacts', { schema: contactLanguagesContract }, async (request) => contactLanguages(request, request.query))
})
