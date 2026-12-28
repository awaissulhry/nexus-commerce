/**
 * Content 2026-12-24 — may A+ content and Brand Stories be sent to Amazon, and by whom? The ONE switch of the page (Content ›
 * A+ content) and of Claude's A+ change tools. Amazon's own publish mode (NEXUS_ENABLE_AMAZON_PUBLISH, AMAZON_PUBLISH_MODE)
 * stands behind it in the channel gateway, always.
 *
 *   NEXUS_APLUS_SEND not set   as before this page: Claude's tools send what a person approved; the page's button is off
 *   off                        nobody sends
 *   test                       only a document whose every ASIN is in NEXUS_APLUS_SEND_TEST_ASINS (comma-separated)
 *   on                         both send
 */
export type AplusSender = 'page' | 'claude'
export type AplusSendMode = 'unset' | 'off' | 'test' | 'on'

export function aplusSendMode(env: NodeJS.ProcessEnv = process.env): AplusSendMode {
  const raw = (env.NEXUS_APLUS_SEND ?? '').trim().toLowerCase()
  if (!raw) return 'unset'
  if (raw === 'on' || raw === '1' || raw === 'true') return 'on'
  if (raw === 'test') return 'test'
  // A word nobody knows is a closed door.
  return 'off'
}

export function aplusTestAsins(env: NodeJS.ProcessEnv = process.env): string[] {
  return [...new Set((env.NEXUS_APLUS_SEND_TEST_ASINS ?? '').toUpperCase().split(/[^A-Z0-9]+/).filter(asin => /^[A-Z0-9]{10}$/.test(asin)))]
}

export const APLUS_SEND_OFF = 'Not sent: sending to Amazon is off.'

/** Why this sender may not send a document on these ASINs, in one sentence; null = it may. */
export function aplusSendRefusal(sender: AplusSender, asins: readonly string[], env: NodeJS.ProcessEnv = process.env): string | null {
  const mode = aplusSendMode(env)
  if (mode === 'on' || (mode === 'unset' && sender === 'claude')) return null
  if (mode !== 'test') return APLUS_SEND_OFF
  const allowed = aplusTestAsins(env)
  if (!allowed.length) return 'Not sent: sending to Amazon is open for a test only, and no test product is chosen yet.'
  const other = asins.filter(asin => !allowed.includes(asin.toUpperCase()))
  if (!asins.length) return 'Not sent: sending to Amazon is open for a test only. Put this document on the test product first.'
  return other.length ? `Not sent: sending to Amazon is open for the test product only. ${other.length === 1 ? `${other[0]} is` : `${other.length} ASINs are`} not part of the test.` : null
}
