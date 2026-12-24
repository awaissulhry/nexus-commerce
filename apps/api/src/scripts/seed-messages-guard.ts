/** Which database the made-up chats may go into: only one on this machine whose name says that it is no real one. */
export const DEFAULT_WORKSPACE = 'nexus_legacy_workspace'
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

/** Null = allowed; else why not. */
export function foreignDatabase(url: string | undefined): string | null {
  if (!url) return 'DATABASE_URL is not set.'
  let host = ''
  let name = ''
  try { const parsed = new URL(url); host = parsed.hostname; name = decodeURIComponent(parsed.pathname.slice(1)) } catch { return 'DATABASE_URL is not a database address.' }
  if (!LOCAL_HOSTS.has(host)) return `the database is on ${host}, not on this machine.`
  if (!/(^|_)(development|look|test)($|_)/.test(name) || /prod/i.test(name)) return `the database "${name}" may be a real one: its name must say development, look or test.`
  return null
}
export function refuseForeignDatabase(url: string | undefined): void {
  const problem = foreignDatabase(url)
  if (!problem) return
  console.error(`REFUSED: ${problem}`)
  process.exit(1)
}
