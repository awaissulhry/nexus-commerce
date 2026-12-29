#!/usr/bin/env node
/**
 * check-refusals-both — RULE: in a folder that is DONE, the server refuses in English and in Italian.
 *
 * Many pages show the server's own sentence when it says no. An Italian reader then read English. A refusal can carry both (factory-domain
 * core/errors.ts), and the web shows the reader's own (factory-web lib/api/errors.ts):
 *   throw new ConflictError('The basket is with another team.', 'Il cesto è di un’altra squadra.')      the same for Forbidden, NotFound, InvalidState
 *   throw new ValidationError(en, issues, it)                 throw new DomainError(code, en, issues, { en, it })
 *   { path: 'refusal/OTHER_TEAM', ...inWords(en, it) }        an issue; one that says the error's own sentence is enough for both
 * An error class of a module takes `it?: string` and gives it to `super` and to its issue.
 *
 *   { path, ...saidOf(refusal) }                              hands on what another refusal says, in both languages; `message: refusal.message` loses one
 *   new ConflictError(refusal.message, saidOf(refusal).words?.it)      the same for an error
 *
 * Asked, in the folders of DONE below (a ratchet: a folder is added when its last sentence has its Italian, and never leaves): every `new …Error('…')`,
 * every `refuse(…, '…')` and every `{ path | code | fix | column, message: '…' }` that is written out in the file. Not seen: a sentence that comes out of a
 * function or a constant.
 *
 * Italian: short and simple, as a good colleague says it, with what to do next. The portal says "voi", the office and the floor "tu".
 *
 * Run:  node scripts/factory/check-refusals-both.mjs                       the guard; exit 1 on any fault
 *       node scripts/factory/check-refusals-both.mjs --count               how many sentences are left, by folder
 *       node scripts/factory/check-refusals-both.mjs --list <regexp> <file.tsv>    each sentence of these paths once: number, kind, place, English
 *       node scripts/factory/check-refusals-both.mjs --put <regexp> <file.tsv>     puts in the Italian of <file.tsv>.it: lines "number<TAB>Italian"; `${…}` as
 *                                                                                  in the English; a line that begins with "=" is code (a ? 'x' : 'y')
 *       node scripts/factory/check-refusals-both.mjs --carry <regexp>              writes `saidOf` wherever these paths hand a sentence on in one language
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

/** The folders (or files) where every refusal has both languages. */
export const DONE = [
  'apps/factory-api/src/modules/compliance/substances/importer.ts',
  'apps/factory-api/src/modules/inventory/opening/importer.ts',
  'apps/factory-api/src/modules/inventory/receipts/hide-list.ts',
  'apps/factory-api/src/modules/parties/importer.ts',
  'apps/factory-api/src/modules/planning/settings/importer.ts',
  'apps/factory-api/src/modules/plant/machines/import.ts',
  'apps/factory-api/src/modules/product/bom/importer.ts',
  'apps/factory-api/src/modules/product/grading/importer.ts',
  'apps/factory-api/src/modules/product/materials/importer.ts',
  'apps/factory-api/src/modules/product/measures/importer.ts',
  'apps/factory-api/src/modules/production/baskets/',
  'apps/factory-api/src/modules/production/calls/',
  'apps/factory-api/src/modules/production/scans/',
  'apps/factory-api/src/modules/production/terminal/',
  'apps/factory-api/src/modules/purchasing/ship-notices/importer.ts',
  'apps/factory-api/src/modules/purchasing/suppliers-depth/import-prices.ts',
  'apps/factory-api/src/modules/safety/incidents/',
  'apps/factory-api/src/modules/sales/change-requests/',
  'apps/factory-api/src/modules/sales/customer-file-asks/',
  'apps/factory-api/src/modules/sales/line-asks/',
  'apps/factory-api/src/modules/sales/order-import/',
  'apps/factory-api/src/modules/sales/portal-documents/',
  'apps/factory-api/src/modules/sales/portal-ordering/',
  'apps/factory-api/src/modules/sales/portal-orders/',
  'apps/factory-api/src/modules/sales/portal-requests/',
  'apps/factory-api/src/modules/sales/portal-returns/',
  'apps/factory-api/src/modules/sales/portal-samples/',
  'apps/factory-api/src/modules/sales/pricelists/import-version.ts',
  'apps/factory-api/src/modules/sales/pricing-depth/importer.ts',
  'apps/factory-api/src/modules/shipping/cartons/',
  'apps/factory-api/src/modules/shipping/labels/',
  'apps/factory-api/src/modules/shipping/packing-phone/',
  'apps/factory-api/src/modules/shipping/packing/',
  'apps/factory-api/src/platform/auth/floor/',
  'apps/factory-api/src/platform/fields/importer.ts',
  'apps/factory-api/src/platform/imports/',
  'packages/factory-domain/src/auth/floor/',
  'packages/factory-domain/src/compliance/substances/importer.ts',
  'packages/factory-domain/src/fields/importer.ts',
  'packages/factory-domain/src/imports/',
  'packages/factory-domain/src/inventory/locations/importer.ts',
  'packages/factory-domain/src/inventory/opening/importer.ts',
  'packages/factory-domain/src/inventory/receipts/hide-list.ts',
  'packages/factory-domain/src/parties/importer.ts',
  'packages/factory-domain/src/planning/settings/importer.ts',
  'packages/factory-domain/src/plant/importer.ts',
  'packages/factory-domain/src/product/bom/importer.ts',
  'packages/factory-domain/src/product/commerce-import/importer.ts',
  'packages/factory-domain/src/product/grading/importer.ts',
  'packages/factory-domain/src/product/materials/importer.ts',
  'packages/factory-domain/src/product/measures/importer.ts',
  'packages/factory-domain/src/product/routing/importer.ts',
  'packages/factory-domain/src/production/baskets/',
  'packages/factory-domain/src/production/calls/',
  'packages/factory-domain/src/purchasing/suppliers-depth/importer.ts',
  'packages/factory-domain/src/safety/incidents/',
  'packages/factory-domain/src/sales/change-requests/',
  'packages/factory-domain/src/sales/line-asks/',
  'packages/factory-domain/src/sales/order-import/',
  'packages/factory-domain/src/sales/portal-ordering/',
  'packages/factory-domain/src/sales/portal-requests/',
  'packages/factory-domain/src/sales/portal-returns/',
  'packages/factory-domain/src/sales/pricing-depth/importer.ts',
  'packages/factory-domain/src/shipping/cartons/',
  'packages/factory-domain/src/shipping/labels/',
  'packages/factory-domain/src/shipping/packing/',
]

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const TREES = ['apps/factory-api/src', 'packages/factory-domain/src']
/** Errors that take the Italian as their second word. */
const PLAIN = new Set(['ConflictError', 'ForbiddenError', 'NotFoundError', 'InvalidStateError', 'UnauthenticatedError'])
/** Errors for a programmer, or of another server: no person reads them. */
const FOR_US = new Set(['Error', 'RangeError', 'TypeError', 'ProviderError', 'ApiError', 'DryRunWriteError', 'ImporterDefinitionError'])
const HELPER = /^(refuse|refused|refusal|fail|deny|reject|conflict|invalid|stop|block)$/

const literal = (node) => ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)
/** Words a person reads: two of them at least, with a beginning (`'option effect'` is a piece that a helper puts into its own sentence). */
const sentence = (node) => node !== undefined && literal(node) && / /.test(node.getText()) && /[A-Za-z]{2,}[ '’]/.test(node.getText()) && !/^[`'"][a-z]/.test(node.getText())
/** The sentence of another refusal (`refusal.message`), not of an error that a library threw. */
const handedOn = (node) => ts.isPropertyAccessExpression(node) && node.name.text === 'message' && !node.questionDotToken && !/^(error|err|cause|caught|e|reason)$/.test(node.expression.getText())
const both = (text) => /\bwords\b|\binWords\(|\binBoth\(|\bit:|\? undefined :/.test(text)

/** The refusals of a file that have no Italian: `kind` says how the Italian goes in; `en` is the English as it is written. */
export function englishOnly(file, text) {
  if (!/Error\(|message|refus|fail\(|deny\(|invalid\(/.test(text)) return []
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const found = []
  const add = (kind, said, more = {}) => found.push({ file, line: source.getLineAndCharacterOfPosition(said.getStart()).line + 1, kind, en: said.getText(), at: said.getEnd(), ...more })

  const error = (node) => {
    const name = node.expression.text
    const args = [...(node.arguments ?? [])]
    if (PLAIN.has(name) && args.length === 1 && handedOn(args[0])) return add('handed on', args[0], { from: args[0].getEnd(), to: args[0].getEnd(), carry: `, saidOf(${args[0].expression.getText()}).words?.it` })
    const place = args.findIndex((arg) => sentence(arg) || (ts.isConditionalExpression(arg) && (sentence(arg.whenTrue) || sentence(arg.whenFalse))))
    if (place < 0) return
    const said = args[place]
    const rest = args.slice(place + 1)
    const after = rest.map((arg) => arg.getText()).join(', ')
    // An issue that says the same sentence carries the Italian for both; it is found by itself below.
    if (rest.some((arg) => arg.getText().includes(said.getText())) || both(after)) return
    const more = { name, args: args.length, end: args.at(-1).getEnd() }
    const known = PLAIN.has(name) ? args.length === 1 : name === 'ValidationError' ? args.length <= 2 : name === 'DomainError' ? args.length <= 3 : null
    if (known === false) return
    if (known === null) return args.filter(sentence).length > 1 ? undefined : add('own', said, more)
    if (!ts.isConditionalExpression(said) || (sentence(said.whenTrue) && sentence(said.whenFalse))) return add('error', said, more)
    // "one problem: its own words; more: this sentence".
    // Said only sometimes, else the error's own: the Italian is written as code with the same question.
    if (said.whenFalse.getText() === 'undefined') add('error', said, more)
    else if (sentence(said.whenFalse)) add('error', said.whenFalse, { ...more, unless: said.condition.getText() })
    else add('own', said, more)
  }
  const helper = (node) => {
    const args = [...node.arguments]
    const said = args.filter(sentence)
    if (said.length === 1 && !both(node.getText())) add('helper', said[0], { name: node.expression.text })
  }
  const issue = (node) => {
    const names = new Map(node.properties.map((property) => [property.name?.getText(), property]))
    const message = names.get('message')
    // What a form's own check says (its path is a list) has one language.
    if (message && ts.isPropertyAssignment(message) && handedOn(message.initializer) && !/\.path\.join\(/.test(node.getText()) && (names.has('path') || names.has('column') || node.properties.length === 1)) {
      const said = message.initializer
      const alone = node.properties.length === 1
      if (!both(node.getText()) && !/saidOf\(/.test(node.getText())) add('handed on', said, { from: (alone ? node : message).getStart(), to: (alone ? node : message).getEnd(), carry: `${alone ? '' : '...'}saidOf(${said.expression.getText()})` })
      return
    }
    if (!message || !ts.isPropertyAssignment(message) || !['path', 'code', 'fix', 'column'].some((name) => names.has(name)) || ['words', 'it', 'messageIt', 'said'].some((name) => names.has(name))) return
    const said = message.initializer
    if (node.properties.some((property) => ts.isSpreadAssignment(property) && /\bwords\b|saidOf\(/.test(property.getText()))) return
    if (sentence(said) || (ts.isConditionalExpression(said) && sentence(said.whenTrue) && sentence(said.whenFalse))) add('issue', said, { from: message.getStart(), to: message.getEnd() })
  }
  const visit = (node) => {
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && /Error$/.test(node.expression.text) && !FOR_US.has(node.expression.text)) error(node)
    else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && HELPER.test(node.expression.text)) helper(node)
    else if (ts.isObjectLiteralExpression(node)) issue(node)
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

/** The Italian as code: its own quotes, or none after "=". */
const quoted = (text) => (text.startsWith('=') ? text.slice(1) : text.includes('${') ? `\`${text}\`` : text.includes("'") ? JSON.stringify(text) : `'${text}'`)

/** The file with the Italian put in (`italian`: English as written → Italian), and the places a person must finish. */
export function withItalian(file, text, italian) {
  const edits = []
  const look = []
  let words = false
  for (const one of englishOnly(file, text)) {
    const it = italian.get(one.en)
    if (it === undefined) continue
    const code = quoted(it)
    const last = one.unless ? `${one.unless} ? undefined : ${code}` : code
    if (one.kind === 'issue') {
      edits.push([one.from, one.to, `...inWords(${one.en}, ${code})`])
      words = true
    } else if (one.kind === 'helper') {
      edits.push([one.at, one.at, `, ${code}`])
      look.push(`${file}:${one.line} ${one.name}() takes the Italian now: give it the parameter`)
    } else if (one.kind === 'own' || one.kind === 'handed on') look.push(`${file}:${one.line} ${one.name}: not put in, do it by hand`)
    else if (one.name === 'ValidationError') edits.push([one.end, one.end, `${one.args === 1 ? ', []' : ''}, ${last}`])
    else if (one.name === 'DomainError') edits.push([one.end, one.end, `${one.args === 2 ? ', undefined' : ''}, ${one.unless ? `${one.unless} ? undefined : ` : ''}{ en: ${one.en}, it: ${code} }`])
    else edits.push([one.end, one.end, `, ${last}`])
  }
  const done = written(text, edits)
  return { text: words ? asksFor('inWords', file, done) : done, put: edits.length, look }
}

/** The file with both languages handed on wherever it hands on another refusal's sentence. */
export function carried(file, text) {
  const edits = englishOnly(file, text).flatMap((one) => (one.kind === 'handed on' ? [[one.from, one.to, one.carry]] : []))
  return { text: edits.length > 0 ? asksFor('saidOf', file, written(text, edits)) : text, put: edits.length }
}

const written = (text, edits) => edits.sort((a, b) => b[0] - a[0]).reduce((done, [from, to, code]) => done.slice(0, from) + code + done.slice(to), text)

/** The file with the import of a name of the domain's core/errors. */
function asksFor(name, file, text) {
  let done = text
  if (!new RegExp(`import \\{[^}]*\\b${name}\\b[^}]*\\} from '[^']*core/errors'`).test(done)) {
    // The server has a core/errors of its own: the name comes from the domain's.
    const line = (file.startsWith('packages/factory-domain/') ? /import (type )?\{([^}]*)\} from '([^']*core\/errors)'/ : /import (type )?\{([^}]*)\} from '(@nexus\/factory-domain\/core\/errors)'/).exec(done)
    if (line) done = done.replace(line[0], `import { ${name}, ${line[1] ? line[2].split(',').filter((other) => other.trim()).map((other) => `type ${other.trim()}`).join(', ') : line[2].trim().replace(/,$/, '')} } from '${line[3]}'`)
    else {
      const near = relative(dirname(file), 'packages/factory-domain/src/core/errors')
      const from = file.startsWith('packages/factory-domain/') ? (near.startsWith('.') ? near : `./${near}`) : '@nexus/factory-domain/core/errors'
      const first = done.search(/^import /m)
      done = `${done.slice(0, Math.max(first, 0))}import { ${name} } from '${from}'\n${done.slice(Math.max(first, 0))}`
    }
  }
  return done
}

const filesOf = (folder) =>
  readdirSync(join(ROOT, folder), { withFileTypes: true }).flatMap((entry) => {
    const path = `${folder}/${entry.name}`
    if (entry.isDirectory()) return /^(generated|golden-flow|testing)$/.test(entry.name) ? [] : filesOf(path)
    // A contract speaks about the shape of a request, to a programmer; in-italian.ts is the second language itself.
    return /\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) && !/^(contracts?|in-italian)\.ts$/.test(entry.name) ? [path] : []
  })
const read = (file) => readFileSync(join(ROOT, file), 'utf8')

function run([mode, pattern, sheet]) {
  const files = TREES.flatMap(filesOf)
  if (mode === '--count') {
    const left = new Map()
    for (const file of files) {
      const folder = file.split('/').slice(0, file.startsWith('apps/') ? 6 : 5).join('/')
      const count = englishOnly(file, read(file)).length
      if (count > 0) left.set(folder, (left.get(folder) ?? 0) + count)
    }
    for (const [folder, count] of [...left].sort((a, b) => b[1] - a[1])) console.log(`${String(count).padStart(5)}  ${folder}`)
    console.log(`${String([...left.values()].reduce((sum, count) => sum + count, 0)).padStart(5)}  in all`)
    return 0
  }
  if (mode === '--list' || mode === '--put') {
    const asked = files.filter((file) => new RegExp(pattern).test(file))
    if (mode === '--list') {
      const once = new Map()
      for (const file of asked) for (const one of englishOnly(file, read(file))) once.set(one.en, [...(once.get(one.en) ?? []), one])
      writeFileSync(sheet, [...once].map(([en, places], index) => `${index + 1}\t${places[0].kind}${places[0].name ? `:${places[0].name}` : ''}\t${places[0].file}:${places[0].line}${places.length > 1 ? ` ×${places.length}` : ''}\t${en.replace(/\n\s*/g, ' ')}\n`).join(''))
      writeFileSync(`${sheet}.json`, JSON.stringify([...once.keys()]))
      console.log(`${once.size} sentence(s) in ${[...once.values()].flat().length} place(s): ${sheet}`)
      return 0
    }
    const keys = JSON.parse(readFileSync(`${sheet}.json`, 'utf8'))
    const italian = new Map(readFileSync(`${sheet}.it`, 'utf8').split('\n').flatMap((line) => (/^\d+\t./.test(line) ? [[keys[Number(line.split('\t')[0]) - 1], line.slice(line.indexOf('\t') + 1).trim()]] : [])))
    let put = 0
    for (const file of asked) {
      const before = read(file)
      const after = withItalian(file, before, italian)
      put += after.put
      for (const line of after.look) console.log(`  look: ${line}`)
      if (after.text !== before) writeFileSync(join(ROOT, file), after.text)
    }
    console.log(`${put} place(s) have their Italian now`)
    return 0
  }
  if (mode === '--carry') {
    let put = 0
    for (const file of files.filter((one) => new RegExp(pattern).test(one))) {
      const after = carried(file, read(file))
      put += after.put
      if (after.put > 0) writeFileSync(join(ROOT, file), after.text)
    }
    console.log(`${put} place(s) hand on both languages now`)
    return 0
  }
  const faults = files.filter((file) => DONE.some((folder) => file.startsWith(folder))).flatMap((file) => englishOnly(file, read(file)))
  for (const one of faults) console.error(`${one.file}:${one.line} — refuses in English only: ${one.en.slice(0, 160)}`)
  if (faults.length > 0) console.error(`check-refusals-both: ${faults.length} refusal(s) without Italian in a folder that has both (how: the head of this script)`)
  else console.log(`check-refusals-both: ok (${DONE.length} folder(s) refuse in both languages)`)
  return faults.length > 0 ? 1 : 0
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(run(process.argv.slice(2)))
