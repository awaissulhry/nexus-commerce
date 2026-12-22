import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { officeAuthOf } from '../sessions/office-auth'
import { changeColleague, colleagues, deactivateColleague, inviteColleague, myAccess, pauseColleague, resendColleagueInvitation, revokeColleagueInvitation } from './colleagues'
import {
  changeContract,
  colleagueChangeContract,
  colleagueDeactivateContract,
  colleagueInviteContract,
  colleagueResendContract,
  colleagueRevokeContract,
  colleaguesContract,
  colleagueStatusContract,
  inviteContract,
  loginsContract,
  myAccessContract,
  organisationsContract,
  passwordLinkContract,
  portalAccessContract,
  previewContract,
  productionChangeContract,
  productionContract,
  resendContract,
  revokeContract,
  signInLinkContract,
  settingsContract,
  statusContract,
  stopPasswordLinkContract,
  // B-CP-078
  factoryDesignerContract,
  factoryDesignerChoicesContract,
  factoryDesignerChangeContract,
  portalFactoryDesignerContract,
} from './contract'
import { manifest } from './manifest'
import { factoryDesigner, factoryDesignerChoices, portalFactoryDesigner, setFactoryDesigner } from './designer' // B-CP-078
import { changePerson, changeProduction, changeSettings, changeStatus, invitePerson, organisations, portalAccess, preview, productionLimits, resendInvitation, revokeInvitation, signInLink } from './office'
import { logins } from './logins'
import { passwordLink, stopPasswordLink } from './password-link'

/**
 * Partner organisations, their people and roles (B-W2b-162; PLT-006, PLT-021, PLT-022, SAL-060, SCM-092):
 *
 * GET   /partners                                              the partner organisations (Admin › Users "Partners")
 * GET   /partners/logins[?partyId=]                            who can sign in, organisation by organisation, each with one state
 * GET   /partners/:partyId                                     a party's Portal access: switch, limits, roles, people
 * POST  /partners/:partyId/settings                            portal on/off, people and roles allowed, production progress (C1)
 * GET   /partners/:partyId/production                          B-PR-14: the customer's production limits (the limits card)
 * PUT   /partners/:partyId/production                          B-PR-14: level, urgency switch and quota, asks, approver, second person
 * POST  /partners/:partyId/people                              invite a person (role, capabilities, end of access)
 * POST  /partners/:partyId/people/:userId/invitation           the invitation again
 * POST  /partners/:partyId/people/:userId/invitation/revoke    the open invitation stops
 * POST  /partners/:partyId/people/:userId/sign-in-link         glitch hunt C1: a portal sign-in link by hand while no mail can go
 * POST  /partners/:partyId/people/:userId/password-link[/stop] a link for a new password by hand while no mail can go (customers)
 * PATCH /partners/:partyId/people/:userId                      role, capabilities, end of access
 * POST  /partners/:partyId/people/:userId/{suspend|reactivate|deactivate}
 * POST  /partners/:partyId/preview                             the party's portal, read-only, in this browser
 * GET   /partners/:partyId/factory-designer                    B-CP-078: the factory designer and backup ("Who looks after …")
 * GET   /partners/:partyId/factory-designer/choices            B-CP-078: who may be named
 * PUT   /partners/:partyId/factory-designer                    B-CP-078: the designer and backup (the stored version; no step-up)
 * GET   /portal/factory-designer                               B-CP-078: the one name the customer may ask
 * GET   /portal/access                                         "My access"
 * GET   /portal/colleagues                                     the organisation's people
 * POST  /portal/colleagues                                     the admin invites a colleague
 * PATCH /portal/colleagues/:userId                             the admin changes a colleague's role
 * POST  /portal/colleagues/:userId/deactivate                  the admin deactivates a colleague
 * POST  /portal/colleagues/:userId/invitation[/revoke]         B-CP-073: a customer's admin sends an invitation again, or withdraws it
 * POST  /portal/colleagues/:userId/{suspend|reactivate}        B-CP-073: a customer's admin pauses access or gives it back
 */
export default defineRoutes('auth-partners', manifest, async (app) => {
  // Paths stay literal, one call each (scripts/factory/check-route-manifest.mjs reads them).
  const auth = () => officeAuthOf(app)
  app.get('/partners', { schema: organisationsContract }, (request) => organisations(auth(), request))
  app.get('/partners/logins', { schema: loginsContract }, (request) => logins(auth(), request, request.query))
  app.get('/partners/:partyId', { schema: portalAccessContract }, (request) => portalAccess(auth(), request, request.params.partyId))
  app.post('/partners/:partyId/settings', { schema: settingsContract }, (request) => changeSettings(auth(), request, request.params.partyId, request.body, idempotencyKeyFrom(request)))
  // B-PR-14
  app.get('/partners/:partyId/production', { schema: productionContract }, (request) => productionLimits(request, request.params.partyId))
  app.put('/partners/:partyId/production', { schema: productionChangeContract }, (request) => changeProduction(auth(), request, request.params.partyId, request.body, idempotencyKeyFrom(request)))
  app.post('/partners/:partyId/people', { schema: inviteContract }, (request) => invitePerson(auth(), request, request.params.partyId, request.body, idempotencyKeyFrom(request)))
  app.post('/partners/:partyId/people/:userId/invitation', { schema: resendContract }, (request) => resendInvitation(auth(), request, request.params.partyId, request.params.userId, request.body))
  app.post('/partners/:partyId/people/:userId/invitation/revoke', { schema: revokeContract }, (request) => revokeInvitation(auth(), request, request.params.partyId, request.params.userId, request.body))
  // Glitch hunt C1: a portal sign-in link by hand while no mail can go (hand-link.ts).
  app.post('/partners/:partyId/people/:userId/sign-in-link', { schema: signInLinkContract }, (request) => signInLink(auth(), request, request.params.partyId, request.params.userId, request.body, idempotencyKeyFrom(request)))
  app.post('/partners/:partyId/people/:userId/password-link', { schema: passwordLinkContract }, (request) => passwordLink(auth(), request, request.params.partyId, request.params.userId, request.body, idempotencyKeyFrom(request)))
  app.post('/partners/:partyId/people/:userId/password-link/stop', { schema: stopPasswordLinkContract }, (request) => stopPasswordLink(auth(), request, request.params.partyId, request.params.userId))
  app.patch('/partners/:partyId/people/:userId', { schema: changeContract }, (request) => changePerson(auth(), request, request.params.partyId, request.params.userId, request.body, idempotencyKeyFrom(request)))
  app.post('/partners/:partyId/people/:userId/suspend', { schema: statusContract }, (request) => changeStatus(auth(), request, request.params.partyId, request.params.userId, request.body, 'suspend'))
  app.post('/partners/:partyId/people/:userId/reactivate', { schema: statusContract }, (request) => changeStatus(auth(), request, request.params.partyId, request.params.userId, request.body, 'reactivate'))
  app.post('/partners/:partyId/people/:userId/deactivate', { schema: statusContract }, (request) => changeStatus(auth(), request, request.params.partyId, request.params.userId, request.body, 'deactivate'))
  app.post('/partners/:partyId/preview', { schema: previewContract }, (request, reply) => preview(auth(), request, reply, request.params.partyId, request.body))

  // B-CP-078
  app.get('/partners/:partyId/factory-designer', { schema: factoryDesignerContract }, (request) => factoryDesigner(auth(), request, request.params.partyId))
  app.get('/partners/:partyId/factory-designer/choices', { schema: factoryDesignerChoicesContract }, (request) => factoryDesignerChoices(auth(), request, request.params.partyId))
  app.put('/partners/:partyId/factory-designer', { schema: factoryDesignerChangeContract }, (request) => setFactoryDesigner(auth(), request, request.params.partyId, request.body, idempotencyKeyFrom(request)))
  app.get('/portal/factory-designer', { schema: portalFactoryDesignerContract }, (request) => portalFactoryDesigner(app, request))

  app.get('/portal/access', { schema: myAccessContract }, (request) => myAccess(app, request))
  app.get('/portal/colleagues', { schema: colleaguesContract }, (request) => colleagues(app, request))
  app.post('/portal/colleagues', { schema: colleagueInviteContract }, (request) => inviteColleague(app, request, request.body, idempotencyKeyFrom(request)))
  app.patch('/portal/colleagues/:userId', { schema: colleagueChangeContract }, (request) => changeColleague(app, request, request.params.userId, request.body, idempotencyKeyFrom(request)))
  app.post('/portal/colleagues/:userId/deactivate', { schema: colleagueDeactivateContract }, (request) => deactivateColleague(app, request, request.params.userId, request.body))
  // B-CP-073
  app.post('/portal/colleagues/:userId/invitation', { schema: colleagueResendContract }, (request) => resendColleagueInvitation(app, request, request.params.userId, request.body, idempotencyKeyFrom(request)))
  app.post('/portal/colleagues/:userId/invitation/revoke', { schema: colleagueRevokeContract }, (request) => revokeColleagueInvitation(app, request, request.params.userId, request.body, idempotencyKeyFrom(request)))
  app.post('/portal/colleagues/:userId/suspend', { schema: colleagueStatusContract }, (request) => pauseColleague(app, request, request.params.userId, request.body, 'suspend', idempotencyKeyFrom(request)))
  app.post('/portal/colleagues/:userId/reactivate', { schema: colleagueStatusContract }, (request) => pauseColleague(app, request, request.params.userId, request.body, 'reactivate', idempotencyKeyFrom(request)))
})
