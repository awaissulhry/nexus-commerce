#!/usr/bin/env node
/**
 * check-mailbox-reading — RULE: the factory reads in a mailbox through ONE door, and only there: it looks for letters that say "this mail
 * did not arrive", and for nothing else (apps/factory-api/src/adapters/mailbox/imap.ts holds the wall, and its tests prove it). A second
 * way to a mailbox would go round that wall without anybody seeing it. So no source outside that file may, read with the TypeScript
 * parser (comments are never mistaken for code):
 *   1. name a reading server or its door in a text or a number: a host beginning with imap or pop, port 993 or 995;
 *   2. say a word of that language: LOGIN "…, EXAMINE, SELECT INBOX, UID FETCH, UID SEARCH, UID STORE, BODY[, BODY.PEEK;
 *   3. import a client that reads mailboxes (imapflow, node-imap, imap, imap-simple, emailjs-imap-client, poplib, node-pop3, …), or name
 *      a mail service's own reading interface (gmail.googleapis.com, /gmail/v1, graph.microsoft.com, https://mail.google.com/);
 *   4. import the door itself: only its adapter (adapters/mailbox/mailbox.ts) does, whose calls run inside the gateway.
 * Bad words can be written in another way; so three short lists of what is ALLOWED hold it too:
 *   5. SOCKETS: who may open a connection of their own (node:net, node:tls). Every other file has only the gateway's web calls;
 *   6. no package.json of the factory, nor the whole project's, holds a package that reads mail (also the general ones of a mail service);
 *   7. THE_WALL: what the door gives to others and every sentence it may say, word for word as they stand in imap.ts, one place where it
 *      writes to the mailbox, and before it the line that refuses every other sentence. Whoever changes the wall changes it in two files, and a reader looks at it.
 * What no guard sees: a name put together from pieces while the program runs. A reader does.
 * Scanned: apps/factory-api/src, packages/factory-db/{src,seed}, packages/factory-domain/src, packages/db-kit/src. Not scanned: tests and
 * test support (`testing.ts`, `testing/`), which play the mail service; generated code and build output. For 5 test support, the scripts
 * beside src and apps/factory-web are scanned too.
 *
 * Run: node scripts/factory/check-mailbox-reading.mjs [root] — root is the repository (default) or a copy of its layout (the plant
 * tests). Exit 1 on any violation, one per line as file:line.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const ROOT = resolve(process.argv[2] ?? fileURLToPath(new URL('../..', import.meta.url)))
const SCANNED = ['apps/factory-api/src', 'packages/factory-db/src', 'packages/factory-db/seed', 'packages/factory-domain/src', 'packages/db-kit/src']
const DOOR = 'apps/factory-api/src/adapters/mailbox/imap.ts'
const KEEPER = 'apps/factory-api/src/adapters/mailbox/mailbox.ts'
/** 5. Everything that may open a connection of its own: the virus scanner, and the mailbox (its test server too). */
const SOCKETS = new Set(['apps/factory-api/src/adapters/clamav/clamd.ts', DOOR, 'apps/factory-api/src/adapters/mailbox/smtp.ts', 'apps/factory-api/src/adapters/mailbox/testing.ts'])
const SOCKET_ROOTS = ['apps/factory-api', 'apps/factory-web', 'packages/factory-db', 'packages/factory-domain', 'packages/db-kit']
const SOCKET = /^(?:node:)?(?:net|tls)$/
/** 6. */
const PACKAGES = ['', 'apps/factory-api', 'apps/factory-web', 'packages/factory-db', 'packages/factory-domain', 'packages/db-kit']
/** 7. The door as a reader approved it. */
const THE_WALL = {
  exports: ['ImapStep', 'ImapError', 'READING_SERVERS', 'ImapVisit', 'LETTERS_A_LOOK', 'lookForReturned'],
  servers: "Object.freeze({ GMAIL: { host: 'imap.gmail.com', port: 993 } })",
  /** The first thing say() does. */
  asks: "if (!ALLOWED.some((allowed) => allowed.test(command))) throw new Error('This is not a thing the app may say to a mailbox.')",
  sentences: [
    String.raw`/^LOGIN "(?:[^"\\\r\n]|\\["\\])+" "(?:[^"\\\r\n]|\\["\\])+"$/`,
    String.raw`/^EXAMINE INBOX$/`,
    String.raw`/^UID SEARCH UID \d+:\* SINCE \d{1,2}-[A-Z][a-z]{2}-\d{4} OR FROM "mailer-daemon" FROM "postmaster"$/`,
    String.raw`/^UID FETCH \d+ \(UID BODY\.PEEK\[HEADER\.FIELDS \(FROM CONTENT-TYPE IN-REPLY-TO REFERENCES\)\]\)$/`,
    String.raw`/^UID FETCH \d+ \(UID BODY\.PEEK\[2\.MIME\] BODY\.PEEK\[3\.MIME\]\)$/`,
    String.raw`/^UID FETCH \d+ \(UID BODY\.PEEK\[3\.HEADER\.FIELDS \(MESSAGE-ID X-GOOGLE-ORIGINAL-MESSAGE-ID\)\]\)$/`,
    String.raw`/^UID FETCH \d+ \(UID BODY\.PEEK\[HEADER\.FIELDS \(FROM AUTHENTICATION-RESULTS\)\] BODY\.PEEK\[2\]<0\.32768>\)$/`,
    String.raw`/^LOGOUT$/`,
  ],
}
const SKIP_DIRS = new Set(['node_modules', 'dist', 'generated', '.next', 'testing'])
const CODE = /\.(?:[cm]?[jt]s|tsx)$/
const NOT_CODE = /\.d\.ts$|\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)testing\.[cm]?[jt]s$/

const CLIENT = /^(?:imapflow|node-imap|imap|imap-simple|emailjs-imap-client|@zone-eu\/.*|poplib|node-pop3|yapople|@googleapis\/gmail|googleapis|@microsoft\/microsoft-graph-client|mail-listener\d*|emailengine-app)$/
const SERVER = /\b(?:imaps?|pop3?s?)(?:[.-][a-z0-9-]+)*\.[a-z]{2,}\b|\bimaps?:\/\/|\bpop3s?:\/\//i
const INTERFACE = /gmail\.googleapis\.com|\/gmail\/v1|graph\.microsoft\.com|mail\.google\.com\/?$/i
const WORD = /^LOGIN "|\bEXAMINE \S|\bSELECT INBOX\b|\bUID (?:FETCH|SEARCH|STORE|COPY|MOVE)\b|\bBODY(?:\.PEEK)?\[/
const PORTS = new Set(['993', '995'])

const posix = (path) => path.split(sep).join('/')
const shown = (path) => posix(relative(ROOT, path))
const violations = []

function codeFiles(dir, { skip = SKIP_DIRS, not = NOT_CODE } = {}) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return skip.has(entry.name) ? [] : codeFiles(path, { skip, not })
    return CODE.test(entry.name) && !not.test(posix(path)) ? [path] : []
  })
}

const sourceOf = (file) => ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : /\.[cm]?js$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS)
const lineOf = (source, node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
/** Is this text the name of a module that is imported, re-exported or required? */
function isModule(node) {
  const { parent } = node
  if ((ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) && parent.moduleSpecifier === node) return true
  if (!ts.isCallExpression(parent) || parent.arguments[0] !== node) return false
  const { expression } = parent
  const called = ts.isIdentifier(expression) ? expression.text : ts.isPropertyAccessExpression(expression) ? expression.name.text : ''
  return expression.kind === ts.SyntaxKind.ImportKeyword || called === 'require' || called === 'getBuiltinModule'
}

function scan(file) {
  const name = shown(file)
  const source = sourceOf(file)
  const report = (node, what) => violations.push(`${name}:${lineOf(source, node)}  ${what}; a mailbox is read only by ${DOOR}`)
  const text = (node, value) => {
    if (SERVER.test(value)) report(node, 'names a reading server')
    else if (INTERFACE.test(value)) report(node, 'names a mail service’s reading interface')
    else if (WORD.test(value)) report(node, 'speaks to a mailbox')
    else if (PORTS.has(value)) report(node, `names port ${value}`)
  }
  const visit = (node) => {
    if (ts.isStringLiteralLike(node)) {
      if (!isModule(node)) text(node, node.text)
      else if (CLIENT.test(node.text)) report(node, `imports ${node.text}`)
      else if (/(?:^|\/)mailbox\/imap(?:\.[cm]?[jt]s)?$|^\.\/imap(?:\.[cm]?[jt]s)?$/.test(node.text) && name !== KEEPER && (node.text.includes('mailbox/') || name.startsWith('apps/factory-api/src/adapters/mailbox/'))) report(node, 'imports the reading door')
    } else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) text(node, node.text)
    else if (ts.isNumericLiteral(node) && PORTS.has(node.text)) report(node, `names port ${node.text}`)
    ts.forEachChild(node, visit)
  }
  visit(source)
}

/** 5. A connection of one's own. */
function sockets(file) {
  const name = shown(file)
  if (SOCKETS.has(name)) return
  const text = readFileSync(file, 'utf8')
  if (!/['"`](?:node:)?(?:net|tls)['"`]/.test(text)) return
  const source = sourceOf(file)
  const visit = (node) => {
    // The bare word is also an amount without tax: it counts where something is loaded.
    if (ts.isStringLiteralLike(node) && SOCKET.test(node.text) && (node.text.startsWith('node:') || isModule(node))) violations.push(`${name}:${lineOf(source, node)}  names the module ${node.text}; only the files in SOCKETS open a connection of their own`)
    ts.forEachChild(node, visit)
  }
  visit(source)
}

/** 6. A package that reads mail. */
function packages(dir) {
  const path = join(ROOT, dir, 'package.json')
  if (!existsSync(path)) return
  const { dependencies = {}, devDependencies = {}, optionalDependencies = {}, peerDependencies = {} } = JSON.parse(readFileSync(path, 'utf8'))
  for (const [name, version] of Object.entries({ ...peerDependencies, ...optionalDependencies, ...devDependencies, ...dependencies })) {
    // `"other": "npm:imapflow@1"` is the same package under another name.
    if ([name, String(version)].some((word) => CLIENT.test(word) || /imap|pop3|mailparser|mail-listener|emailengine|microsoft-graph|googleapis|gmail|nylas/i.test(word))) violations.push(`${dir ? `${dir}/` : ''}package.json  holds ${name}, which reads mail; a mailbox is read only by ${DOOR}`)
  }
}

/** 7. The door is still the door. */
function wall() {
  const path = join(ROOT, DOOR)
  if (!existsSync(path)) return
  const source = sourceOf(path)
  const found = { exports: [], servers: null, sentences: null, asks: null, writes: [] }
  const visit = (node) => {
    const exported = ts.canHaveModifiers(node) && ts.getModifiers(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)
    if (ts.isExportDeclaration(node) || ts.isExportAssignment(node)) found.exports.push(node.getText(source))
    else if (exported) found.exports.push(...(ts.isVariableStatement(node) ? node.declarationList.declarations.map((one) => one.name.getText(source)) : [node.name?.getText(source) ?? 'default']))
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'READING_SERVERS') found.servers = node.initializer?.getText(source) ?? null
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'ALLOWED' && node.initializer && ts.isArrayLiteralExpression(node.initializer)) found.sentences = node.initializer.elements.map((one) => one.getText(source))
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && /^(?:write|end|pipe|cork)$/.test(node.expression.name.text)) found.writes.push(node)
    if (ts.isMethodDeclaration(node) && node.name.getText(source) === 'say') found.asks = { first: node.body?.statements[0]?.getText(source) ?? null, body: node }
    ts.forEachChild(node, visit)
  }
  visit(source)
  const differs = (what) => violations.push(`${DOOR}  ${what} not as this guard keeps them (THE_WALL): a change of the wall is made in both files, and a reader looks at it`)
  if (found.exports.join() !== THE_WALL.exports.join()) differs('what it gives to others is')
  if (found.servers !== THE_WALL.servers) differs('the servers it reads are')
  if (found.sentences?.join('\n') !== THE_WALL.sentences.join('\n')) differs('the sentences it may say are')
  if (found.writes.length !== 1 || !found.asks || found.writes[0].pos < found.asks.body.pos || found.writes[0].end > found.asks.body.end) differs('the places where it writes to the mailbox (one, in say) are')
  if (found.asks?.first !== THE_WALL.asks) differs('the line that refuses every other sentence is')
}

for (const file of SOCKET_ROOTS.flatMap((dir) => codeFiles(join(ROOT, dir), { skip: new Set(['node_modules', 'dist', 'generated', '.next', '.next-walk']), not: /\.d\.ts$|\.(?:test|spec)\.[cm]?[jt]sx?$/ }))) sockets(file)
PACKAGES.forEach(packages)
wall()

let scanned = 0
for (const file of SCANNED.flatMap((dir) => codeFiles(join(ROOT, dir)))) {
  if (shown(file) === DOOR) continue
  scanned++
  scan(file)
}

if (violations.length > 0) {
  console.error(`check-mailbox-reading: ${violations.length} other way(s) to a mailbox\n  ${violations.join('\n  ')}`)
  process.exit(1)
}
console.log(`check-mailbox-reading: ok (one door; ${scanned} source file(s) know no other way to a mailbox)`)
