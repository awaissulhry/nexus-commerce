#!/usr/bin/env node
/**
 * check-outside-writes — RULE: what a write route changes in the database, it changes in a command (apps/factory-api core/command.ts). The few small marks beside
 * one are named below, each with why it does no harm when it is made twice.
 *
 * Why: when the answer of an act was lost, the browser's program asks once more what was done (core/only-tell.ts). The handler then runs behind closed doors: a
 * command without a receipt refuses, and so does every call of the outside (platform/gateway, held by check-integration-calls). A write beside a command has no
 * door. The same goes for a person who presses again under the same id.
 *
 * Looked at: every handler of `app.post/put/patch/delete` in apps/factory-api/src, and every function of ours that it reaches by name (imports, `import * as`,
 * functions of the same file), but not what is handed to `command()` or `runCommand()`: that runs in the command. A write is
 * `<client>.<model>.create|update|upsert|delete…` or `<client>.$executeRaw…` on a client that is no transaction of a command (`tx`),
 * and a transaction of its own (`<client>.$transaction`), for what is written in it goes by the name `tx` too. Read with the TypeScript
 * parser alone, so a client with an unusual name is not seen.
 *
 * Run: node scripts/factory/check-outside-writes.mjs [root]. Exit 1 on a write that is not named, or a name that nobody uses any more.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const ROOT = resolve(process.argv[2] ?? fileURLToPath(new URL('../..', import.meta.url)))
const SRC = join(ROOT, 'apps/factory-api/src')

/** `<file> <function> <model>.<write>`: why it may be made twice. */
const NAMED = {
  'platform/threads/work-state.ts reopenOnSharedMessage thread.updateMany': 'a conversation with a new message is open again: open twice is open',
  'platform/threads/partner/service.ts touchThread thread.updateMany': 'the last activity moves only forward, to the same moment',
  'modules/sales/change-requests/portal.ts touchOrderThread thread.updateMany': 'the last activity moves only forward, to the same moment',
  'platform/shares/post.ts touchThread thread.updateMany': 'the last activity moves only forward, to the same moment',
  'modules/brand-book/access.ts bookWrite $transaction': 'it has a door of its own: mayAct() before it begins',
  'modules/production/scans/views.ts bundleCard $transaction': 'it only reads, all at one moment',
  'modules/production/baskets/read.ts readBasket $transaction': 'it only reads, all at one moment',
  'modules/sales/orders/seen.ts writeMarks orderSeen.createMany': 'one mark for each person and order: a second is skipped',
  'modules/sales/orders/seen.ts writeMarks orderSeen.updateMany': 'seen twice is seen',
  'platform/audit/security-events/record.ts insertSecurityEvent securityEvent.createMany': 'one more line in the log of refusals: each try was one',
  'modules/production/calls/phone-ring/phone.ts turnPhoneOn phoneAlarm.updateMany': 'the phone told of itself: when, no more',
  'modules/production/calls/phone-ring/phone.ts ringTest phoneAlarm.updateMany': 'when the last test ring went out',
  'modules/production/calls/phone-ring/shown.ts phoneShowed phoneAlarm.updateMany': 'the phone said that it showed the ring: twice is once',
  'modules/production/calls/phone-ring/shown.ts phoneShowed callRing.updateMany': 'the phone said that it showed the ring: twice is once',
  'platform/auth/floor/device.ts reportDeviceState device.updateMany': 'battery and network as the device tells them, again and again',
  'platform/auth/portal/account.ts refresh session.updateMany': 'a signed-in person is still there',
  'platform/auth/sessions/routes.ts (handler) session.updateMany': 'a signed-in person is still there',
}

const WRITE = /^(create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert|delete|deleteMany|\$executeRaw|\$executeRawUnsafe|\$transaction)$/
const CLIENT = /^(client|db|c|reader|prisma|database|inner)$/
const ROUTE = /^(post|put|patch|delete)$/
const COMMANDS = new Set(['command', 'runCommand'])
/** It has a door of its own, and writes its ledger behind it. */
const GATEWAY = join(SRC, 'platform/gateway/')

const pathOf = (from, to) => (to.startsWith('.') ? [`${resolve(dirname(from), to)}.ts`, join(resolve(dirname(from), to), 'index.ts')].find((path) => existsSync(path)) : undefined)
const files = new Map()
for (const name of readdirSync(SRC, { recursive: true })) {
  if (!name.endsWith('.ts') || /\.(test|spec)\.ts$|(^|[\\/])testing([\\/]|\.ts$)/.test(name)) continue
  const path = join(SRC, name)
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)
  const names = new Map()
  const stars = new Map()
  const own = new Map()
  for (const statement of source.statements) {
    const bound = ts.isImportDeclaration(statement) ? (statement.importClause?.isTypeOnly ? undefined : statement.importClause?.namedBindings) : ts.isExportDeclaration(statement) ? statement.exportClause : undefined
    const to = bound && statement.moduleSpecifier ? pathOf(path, statement.moduleSpecifier.text) : undefined
    if (to && ts.isNamespaceImport(bound)) stars.set(bound.name.text, to)
    else if (to && 'elements' in bound) for (const one of bound.elements) names.set(one.name.text, { to, name: (one.propertyName ?? one.name).text })
    if (ts.isFunctionDeclaration(statement) && statement.name) own.set(statement.name.text, statement)
    if (ts.isVariableStatement(statement)) for (const one of statement.declarationList.declarations) if (ts.isIdentifier(one.name)) own.set(one.name.text, one)
  }
  files.set(path, { source, names, stars, own })
}

const isFunction = (node) => node && (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node))
const bodyOf = (declared) => (isFunction(declared) ? declared : declared && ts.isVariableDeclaration(declared) && isFunction(declared.initializer) ? declared.initializer : null)
function find(path, name, deep = 0) {
  const file = files.get(path)
  if (!file || deep > 6) return null
  if (file.own.has(name)) return bodyOf(file.own.get(name))
  const from = file.names.get(name)
  return from ? find(from.to, from.name, deep + 1) : null
}
/** A function inside the function that calls it. */
function near(call, name) {
  for (let node = call.parent; node; node = node.parent) {
    if (!ts.isBlock(node)) continue
    for (const statement of node.statements) {
      if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) return statement
      if (ts.isVariableStatement(statement)) for (const one of statement.declarationList.declarations) if (ts.isIdentifier(one.name) && one.name.text === name) return bodyOf(one)
    }
  }
  return null
}
function calleeOf(call) {
  const { expression } = call
  const path = call.getSourceFile().fileName
  if (ts.isIdentifier(expression)) return near(call, expression.text) ?? find(path, expression.text)
  if (ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression)) {
    const star = files.get(path)?.stars.get(expression.expression.text)
    if (star) return find(star, expression.name.text)
  }
  return null
}
const nameOf = (node) => {
  for (let at = node; at; at = at.parent) {
    if (ts.isFunctionDeclaration(at) && at.name && ts.isSourceFile(at.parent)) return at.name.text
    if (ts.isVariableDeclaration(at) && ts.isIdentifier(at.name) && isFunction(at.initializer) && ts.isSourceFile(at.parent.parent.parent)) return at.name.text
    if (ts.isCallExpression(at) && ts.isPropertyAccessExpression(at.expression) && ROUTE.test(at.expression.name.text) && ts.isStringLiteralLike(at.arguments[0] ?? at)) return '(handler)'
  }
  return '(file)'
}

const found = new Map()
const seen = new Set()
function walk(body) {
  if (!body || seen.has(body) || body.getSourceFile().fileName.startsWith(GATEWAY)) return
  seen.add(body)
  const visit = (node) => {
    if (ts.isCallExpression(node) || ts.isTaggedTemplateExpression(node)) {
      const callee = ts.isCallExpression(node) ? node.expression : node.tag
      const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : ts.isIdentifier(callee) ? callee.text : ''
      if (COMMANDS.has(name)) return
      const on = ts.isPropertyAccessExpression(callee) ? callee.expression : null
      const root = on && (name.startsWith('$') ? on : ts.isPropertyAccessExpression(on) ? on.expression : null)
      if (WRITE.test(name) && root && CLIENT.test(root.getText())) {
        const source = node.getSourceFile()
        const key = `${relative(SRC, source.fileName).split('\\').join('/')} ${nameOf(node)} ${name.startsWith('$') ? name : `${on.name.text}.${name}`}`
        if (!found.has(key)) found.set(key, source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1)
      } else if (ts.isCallExpression(node)) walk(calleeOf(node))
    }
    ts.forEachChild(node, visit)
  }
  ts.forEachChild(body, visit)
}

let routes = 0
for (const [path, { source }] of files) {
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ROUTE.test(node.expression.name.text) && node.arguments.length > 1 && ts.isStringLiteralLike(node.arguments[0]) && node.arguments[0].text.startsWith('/')) {
      routes += 1
      const handler = node.arguments.at(-1)
      walk(isFunction(handler) ? handler : ts.isIdentifier(handler) ? find(path, handler.text) : null)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
}

const unnamed = [...found].filter(([key]) => !Object.hasOwn(NAMED, key))
const unused = process.argv[2] ? [] : Object.keys(NAMED).filter((key) => !found.has(key))
if (unnamed.length + unused.length > 0) {
  console.error(`check-outside-writes: ${unnamed.length + unused.length} problem(s)`)
  for (const [key, line] of unnamed) {
    const [file, where, what] = key.split(' ')
    console.error(`  ${file}:${line}  ${where} writes ${what} beside a command: put it into the command, or name it here with why it may be made twice`)
  }
  for (const key of unused) console.error(`  ${key}: named here, and no write route does it any more: take the name away`)
  process.exit(1)
}
console.log(`check-outside-writes: ok (${routes} write routes; ${found.size} small mark(s) beside a command, each named)`)
