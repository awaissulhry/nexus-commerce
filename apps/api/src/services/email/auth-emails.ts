/**
 * Phase S1 (auth core) — transactional auth emails (invite + reset).
 *
 * Uses the shared Resend transport (services/email/transport.ts). Like
 * every outbound email it is dry-run unless NEXUS_ENABLE_OUTBOUND_EMAILS
 * =true — so in dev/staging the invite/reset LINK is still returned to
 * the caller (owner) as a copyable string; email is the delivery bonus,
 * not the dependency (master prompt S0/S1).
 *
 * Security emails deliberately do NOT consult EmailSuppression — an
 * unsubscribe from marketing must never suppress a password reset.
 */

import { businessThatMailsFor } from './mail-service.js'
import { sendEmail, type SendResult } from './transport.js'

/** A mail of a login belongs to no business: when the server cannot send it, a business of the person does. */
const by = async (userId: string) => ({ inBusiness: (await businessThatMailsFor(userId)) ?? undefined })

function webBase(): string {
  return (process.env.NEXUS_WEB_URL ?? 'https://nexus-commerce-web.up.railway.app').replace(/\/$/, '')
}

export function invitationLink(rawToken: string): string {
  return `${webBase()}/accept-invite?token=${encodeURIComponent(rawToken)}`
}

export function passwordResetLink(rawToken: string): string {
  return `${webBase()}/reset-password?token=${encodeURIComponent(rawToken)}`
}

/** The page asks for one press: opening the link alone changes nothing. */
export function emailChangeLink(rawToken: string): string {
  return `${webBase()}/confirm-email?token=${encodeURIComponent(rawToken)}`
}

const wrap = (title: string, body: string) => `
  <div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;overflow-wrap:anywhere;max-width:480px;margin:0 auto;padding:24px;color:#1a1a1a">
    <h1 style="font-size:18px;margin:0 0 16px">${title}</h1>
    ${body}
    <p style="font-size:12px;color:#888;margin-top:24px">Nexus Commerce · If you didn't expect this email you can ignore it.</p>
  </div>`

const button = (href: string, label: string) => `
  <p style="margin:20px 0"><a href="${href}" style="background:#2563eb;color:#fff;text-decoration:none;padding:10px 18px;border-radius:6px;display:inline-block;font-weight:600">${label}</a></p>
  <p style="font-size:12px;color:#666">Or paste this link:<br><span style="word-break:break-all">${href}</span></p>`

export async function sendInvitationEmail(opts: {
  to: string
  roleName: string
  link: string
  expiresAt: Date
}): Promise<SendResult> {
  const html = wrap(
    'You have been invited to Nexus Commerce',
    `<p>You have been invited to join as <strong>${opts.roleName}</strong>. Set your password to activate your account.</p>
     ${button(opts.link, 'Accept invitation')}
     <p style="font-size:12px;color:#666">This invitation expires ${opts.expiresAt.toUTCString()}.</p>`,
  )
  return sendEmail({
    to: opts.to,
    subject: 'Your Nexus Commerce invitation',
    html,
    tag: 'auth-invitation',
  })
}

export async function sendPasswordResetEmail(opts: {
  userId: string
  to: string
  link: string
  expiresAt: Date
}): Promise<SendResult> {
  const html = wrap(
    'Reset your Nexus Commerce password',
    `<p>We received a request to reset your password. This link is valid for a short time and can be used once.</p>
     ${button(opts.link, 'Reset password')}
     <p style="font-size:12px;color:#666">Expires ${opts.expiresAt.toUTCString()}. If you didn't request this, no action is needed — your password is unchanged.</p>`,
  )
  return sendEmail({
    ...(await by(opts.userId)),
    to: opts.to,
    subject: 'Reset your Nexus Commerce password',
    html,
    tag: 'auth-password-reset',
  })
}

const escaped = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** To the NEW address. */
export async function sendEmailChangeLink(opts: { userId: string; to: string; link: string; expiresAt: Date }): Promise<SendResult> {
  return sendEmail({
    ...(await by(opts.userId)), to: opts.to, subject: 'Your new e-mail for Nexus Commerce', tag: 'auth-email-change',
    html: wrap('Is this your new e-mail?', `<p>Somebody wants to sign in to Nexus Commerce with this address from now on. If it was you, open the page and press the button there.</p>
     ${button(opts.link, 'Yes, this is my e-mail')}
     <p style="font-size:12px;color:#666">The link works once, until ${opts.expiresAt.toUTCString()}. If it was not you, do nothing: nothing changes.</p>`),
  })
}

/** To the OLD address, before anything can change. */
export async function sendEmailChangeNotice(opts: { userId: string; to: string; newEmail: string }): Promise<SendResult> {
  return sendEmail({
    ...(await by(opts.userId)), to: opts.to, subject: 'Somebody wants to change your e-mail in Nexus Commerce', tag: 'auth-email-change-notice',
    html: wrap('Is it you who changes the e-mail?', `<p>Somebody who knows your password asked to sign in with <strong>${escaped(opts.newEmail)}</strong> from now on. Nothing is changed yet.</p>
     <p>If it was you, open the link that went to the new address.</p>
     <p><strong>If it was not you:</strong> change your password now, and sign out everywhere (Settings, My account).</p>`),
  })
}

/** To the OLD address, when it is done. */
export async function sendEmailChangedNotice(opts: { userId: string; to: string; newEmail: string }): Promise<SendResult> {
  return sendEmail({
    ...(await by(opts.userId)), to: opts.to, subject: 'Your e-mail in Nexus Commerce is changed', tag: 'auth-email-changed',
    html: wrap('Your e-mail is changed', `<p>From now on you sign in with <strong>${escaped(opts.newEmail)}</strong>. This address does not open Nexus any more.</p>
     <p><strong>If it was not you:</strong> tell an owner of your business at once. They can switch the login off.</p>`),
  })
}
