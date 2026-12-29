/** 13-15, 13-16 — the mail of an alert leads to the alerts of ITS business, and a Slack address in a rule is the one that is used. Nothing leaves this machine. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ mails: [] as Array<{ text: string; html: string }>, rules: [] as any[] }))
vi.mock('../db.js', () => ({ default: {
  alertRule: { findMany: async () => h.rules, update: async () => ({}) },
  alertEvent: { findFirst: async () => null, create: async () => ({ id: 'e1' }), updateMany: async () => ({ count: 0 }), update: async () => ({}) },
  syncLogErrorGroup: { count: async () => 9 },
} }))
vi.mock('./email/transport.js', async (original) => ({ ...(await original<object>()), sendEmail: async (m: { text: string; html: string }) => { h.mails.push(m); return { ok: true } } }))

import { withWorkspace } from '../lib/workspace-context.js'
import { runAlertEvaluator } from './alert-evaluator.service.js'

const posts: string[] = []
const fire = async (...notificationChannels: string[]) => {
  h.rules = [{ id: 'r1', name: 'Errors', metric: 'activeErrorGroups', operator: 'gt', threshold: 1, windowMinutes: 15, channel: null, notificationChannels, enabled: true, lastFired: false }]
  await withWorkspace({ workspaceId: 'shop-one', actorUserId: null, membershipId: null, roleKeys: [] }, () => runAlertEvaluator())
}
beforeEach(() => { h.mails = []; posts.length = 0; vi.stubGlobal('fetch', vi.fn(async (url: string) => { posts.push(String(url)); return new Response('ok') })) })
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

it('🔴 the link in the mail opens the alerts of the business; without an address of the web app it says the way', async () => {
  vi.stubEnv('NEXUS_WEB_URL', 'https://nexus.example.test/')
  await fire('email:a@example.test')
  expect(h.mails[0].text).toContain('https://nexus.example.test/w/shop-one/settings/alerts')
  expect(h.mails[0].html).toContain('href="https://nexus.example.test/w/shop-one/settings/alerts"')
  vi.stubEnv('NEXUS_WEB_URL', '')
  await fire('email:a@example.test')
  expect(h.mails[1].text).toContain('Open Settings, then Alerts.')
  expect(h.mails[1].html).not.toContain('href=')
})
it('🔴 Slack: the address of the rule is used; an older "#name" goes to the address of the server; another address gets nothing', async () => {
  vi.stubEnv('NEXUS_SLACK_WEBHOOK_URL', 'https://hooks.slack.com/services/SERVER')
  await fire('slack:https://hooks.slack.com/services/RULE', 'slack:#alerts', 'slack:https://evil.example.test/x')
  expect(posts).toEqual(['https://hooks.slack.com/services/RULE', 'https://hooks.slack.com/services/SERVER'])
})
