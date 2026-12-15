#!/usr/bin/env node
/**
 * ISR v2 end check (LEAD TASK S 2026-12-15 02:15): scan what a branch ADDS over origin/main for leaks, before it goes
 * public. Read-only: it reads `git diff` and `git log`; it reads no .env file, opens no network, runs nothing else.
 *
 *   node scripts/isr2/leak-scan.mjs                         # feat/isr-v2 vs origin/main (merge base)
 *   node scripts/isr2/leak-scan.mjs --base origin/main --head feat/isr-v2
 *   LEAK_SCAN_EXTRA='1.2.3.4,my.host.example' node scripts/isr2/leak-scan.mjs   # exact strings that must never appear
 *
 * Rules (each hit prints file:line, the rule, and a MASKED snippet; the value itself is never printed):
 *   secret     key shapes (private key blocks, AWS, GitHub, Slack, Stripe, Google, OpenAI/Anthropic, JWT) and
 *              `password|secret|token|api_key = "…"` with a long literal
 *   db-url     a postgres/redis/mysql URL with a password on a host that is not loopback
 *   public-ip  an IPv4 address outside loopback, private ranges, 0.0.0.0, and version-like numbers
 *   email      an e-mail address outside the test names (*.example, example.*, *.test, *.invalid, *.local, localhost,
 *              one-letter placeholder hosts like x.it)
 *   env-file   an added file named .env or .env.* (not .env.example), or code that loads the root .env by path
 *   extra      any string from LEAK_SCAN_EXTRA
 * Commit messages, and author e-mails the base history does not already carry, are scanned too (rule `commit`).
 * A secret-shaped literal that says test/fake/dummy/example/placeholder is skipped (test fixtures).
 * Exit 0 = clean, 1 = hits, 2 = usage / git error.
 */
import { execFileSync } from 'node:child_process'

const args = process.argv.slice(2)
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt }
const base = opt('--base', 'origin/main')
const head = opt('--head', 'feat/isr-v2')

const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 30 })
let mergeBase
try { mergeBase = git('merge-base', base, head).trim() } catch { console.error(`✗ git merge-base ${base} ${head} failed`); process.exit(2) }

// Reserved test names (RFC 2606/6761: .example, .test, .invalid, .local) and one-letter placeholder hosts (a@x.it).
const TEST_MAIL = /@(?:(?:[\w-]+\.)*(?:example(?:\.(?:com|org|net|it))?|[\w-]+\.test|[\w-]+\.invalid|[\w-]+\.local)|localhost|[a-z]\.[a-z]{2,3})$/i
const ALLOWED_MAIL = new Set(['noreply@anthropic.com', 'git@github.com'])
const extra = (process.env.LEAK_SCAN_EXTRA ?? '').split(',').map(s => s.trim()).filter(Boolean)

const SECRET_SHAPES = [
  ['private key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/],
  ['AWS key', /\bAKIA[0-9A-Z]{16}\b/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{30,}\b/],
  ['Slack token', /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/],
  ['Stripe key', /\b[sr]k_live_[A-Za-z0-9]{16,}\b/],
  ['Google key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['OpenAI/Anthropic key', /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}\b/],
  ['JWT', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/],
  ['assigned secret', /\b(?:password|passwd|secret|token|api[_-]?key|client[_-]?secret)\b["']?\s*[:=]\s*["'`]([^"'`\s$]{12,})["'`]/i],
]
const DB_URL = /\b(?:postgres(?:ql)?|redis|rediss|mysql|mongodb(?:\+srv)?):\/\/[^:\s/@'"`]+:([^@\s'"`]+)@([^/:\s'"`]+)/gi
const IPV4 = /(?<![\w.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![\w.])/g
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g

const isLoopback = h => /^(?:127\.|localhost$|0\.0\.0\.0$|::1$|\[::1\]$)/.test(h) || h === 'host.docker.internal'
function isPublicIp(p) {
  const n = p.map(Number)
  if (n.some(x => x > 255)) return false
  const [a, b] = n
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false
  if (a === 169 && b === 254) return false
  if (a === 172 && b >= 16 && b <= 31) return false
  if (a === 192 && b === 168) return false
  if (a === 100 && b >= 64 && b <= 127) return false
  // version-like: 1.2.3.4 with all parts small (semver ranges, OIDs) is not an address worth flagging
  if (n.every(x => x < 10)) return false
  return true
}
const mask = s => (s.length <= 4 ? '****' : `${s.slice(0, 4)}…(${s.length})`)

const hits = []
const hit = (file, line, rule, what) => hits.push({ file, line, rule, what })

function scanLine(file, lineNo, text) {
  for (const [name, re] of SECRET_SHAPES) {
    const m = text.match(re)
    if (m && !/test|fake|dummy|example|changeme|placeholder|xxxx/i.test(m[1] ?? m[0])) hit(file, lineNo, 'secret', `${name}: ${mask(m[1] ?? m[0])}`)
  }
  for (const m of text.matchAll(DB_URL)) {
    if (!isLoopback(m[2]) && !/^\$\{|^<|^\*+$|^x+$|^password$|^pass$|^PASSWORD$/i.test(m[1])) hit(file, lineNo, 'db-url', `password on host ${mask(m[2])}`)
  }
  for (const m of text.matchAll(IPV4)) if (isPublicIp(m.slice(1, 5))) hit(file, lineNo, 'public-ip', mask(m[0]))
  for (const m of text.matchAll(EMAIL)) {
    const mail = m[0].replace(/\.$/, '')
    if (!TEST_MAIL.test(mail) && !ALLOWED_MAIL.has(mail.toLowerCase()) && !/@\d+x\./.test(mail) && !/\.(png|jpe?g|svg|webp)$/i.test(mail)) hit(file, lineNo, 'email', mask(mail))
  }
  if (/(?:['"`(]|\/)(?:\.\.\/)+\.env['"`]/.test(text) || /dotenv[^\n]*path:\s*['"`][^'"`]*\/\.env['"`]/.test(text)) hit(file, lineNo, 'env-file', 'loads a .env by path')
  for (const s of extra) if (text.includes(s)) hit(file, lineNo, 'extra', mask(s))
}

// 1. Added files named .env*
for (const row of git('diff', '--name-status', '--diff-filter=A', mergeBase, head).split('\n').filter(Boolean)) {
  const file = row.split('\t').pop()
  const baseName = file.split('/').pop()
  if (/^\.env(?:\..+)?$/.test(baseName) && baseName !== '.env.example') hit(file, 0, 'env-file', 'an .env file is added')
}

// 2. Added lines of every changed text file
const diff = git('diff', '--unified=0', '--no-color', '--no-ext-diff', mergeBase, head)
let file = null, lineNo = 0
for (const raw of diff.split('\n')) {
  if (raw.startsWith('+++ ')) { file = raw.slice(4).replace(/^b\//, ''); continue }
  if (raw.startsWith('@@')) { lineNo = Number(/\+(\d+)/.exec(raw)?.[1] ?? 0); continue }
  if (raw.startsWith('+') && file && file !== '/dev/null') {
    if (!/package-lock\.json$/.test(file)) scanLine(file, lineNo, raw.slice(1))
    lineNo++
  }
}

// 3. The new commits: messages, and author/committer e-mails that the base history does not already carry
const knownAuthors = new Set(git('log', '--format=%ae%n%ce', base).split('\n').map(s => s.trim().toLowerCase()).filter(Boolean))
for (const c of git('log', '--format=%h%x1f%ae%x1f%ce%x1f%B%x1e', `${mergeBase}..${head}`).split('\x1e').map(s => s.trim()).filter(Boolean)) {
  const [sha, ae, ce, body] = c.split('\x1f')
  for (const mail of [ae, ce]) if (mail && !TEST_MAIL.test(mail) && !ALLOWED_MAIL.has(mail.toLowerCase()) && !knownAuthors.has(mail.toLowerCase())) hit(`commit ${sha}`, 0, 'commit', `author/committer e-mail ${mask(mail)}`)
  body.split('\n').forEach((t, i) => scanLine(`commit ${sha} message`, i + 1, t))
}

const commits = Number(git('rev-list', '--count', `${mergeBase}..${head}`).trim())
console.log(`leak-scan ${head} over ${base} (merge base ${mergeBase.slice(0, 10)}, ${commits} commits)`)
if (!hits.length) { console.log('✓ no hits'); process.exit(0) }
const byRule = {}
for (const h of hits) byRule[h.rule] = (byRule[h.rule] ?? 0) + 1
for (const h of hits) console.log(`  ${h.rule.padEnd(9)} ${h.file}${h.line ? ':' + h.line : ''}  ${h.what}`)
console.log(`✗ ${hits.length} hits: ${Object.entries(byRule).map(([r, n]) => `${r} ${n}`).join(' · ')}`)
process.exit(1)
