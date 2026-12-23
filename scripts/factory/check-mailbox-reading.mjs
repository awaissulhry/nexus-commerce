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
 * Scanned: apps/factory-api/src, packages/factory-db/{src,seed}, packages/factory-domain/src, packages/db-kit/src. Not scanned: tests and
 * test support (`testing.ts`, `testing/`), which play the mail service; generated code and build output.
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
const SKIP_DIRS = new Set(['node_modules', 'dist', 'generated', '.next', 'testing'])
const CODE = /\.(?:[cm]?[jt]s|tsx)$/
const NOT_CODE = /\.d\.ts$|\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)testing\.[cm]?[jt]s$/

const CLIENT = /^(?:imapflow|node-imap|imap|imap-simple|emailjs-imap-client|@zone-eu\/.*|poplib|node-pop3|yapople|@googleapis\/gmail)$/
const SERVER = /\b(?:imaps?|pop3?s?)(?:[.-][a-z0-9-]+)*\.[a-z]{2,}\b|\bimaps?:\/\/|\bpop3s?:\/\//i
const INTERFACE = /gmail\.googleapis\.com|\/gmail\/v1|graph\.microsoft\.com|mail\.google\.com\/?$/i
const WORD = /^LOGIN "|\bEXAMINE \S|\bSELECT INBOX\b|\bUID (?:FETCH|SEARCH|STORE|COPY|MOVE)\b|\bBODY(?:\.PEEK)?\[/
const PORTS = new Set(['993', '995'])

const posix = (path) => path.split(sep).join('/')
const shown = (path) => posix(relative(ROOT, path))
const violations = []

function codeFiles(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return SKIP_DIRS.has(entry.name) ? [] : codeFiles(path)
    return CODE.test(entry.name) && !NOT_CODE.test(posix(path)) ? [path] : []
  })
}

function scan(file) {
  const name = shown(file)
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : /\.[cm]?js$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS)
  const report = (node, what) => violations.push(`${name}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}  ${what}; a mailbox is read only by ${DOOR}`)
  const isModule = (node) => {
    const { parent } = node
    if ((ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) && parent.moduleSpecifier === node) return true
    return ts.isCallExpression(parent) && parent.arguments[0] === node && (parent.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(parent.expression) && parent.expression.text === 'require'))
  }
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
