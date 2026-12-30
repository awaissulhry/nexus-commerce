#!/usr/bin/env node
/**
 * check-refusals-both — RULE: in a folder that is DONE, the server refuses in English and in Italian.
 *
 * Many pages show the server's own sentence when it says no. An Italian reader then read English. A refusal can carry both (factory-domain
 * core/errors.ts), and the web shows the reader's own (factory-web lib/api/errors.ts):
 *   throw new ConflictError('The basket is with another team.', 'Il cesto è di un’altra squadra.')      the same for Forbidden, NotFound, InvalidState
 *   throw new ValidationError(en, issues, it)                 throw new DomainError(code, en, issues, { en, it })
 *   { path: 'refusal/OTHER_TEAM', ...inWords(en, it) }        an issue; one that says the error's own sentence is enough for both
 * A sentence that is handed on (`super(refusal.message)`, `{ path, message: refusal.message }`) keeps its Italian by itself: the answer finds it by the English one.
 *
 *   return said('Line 3 is closed.', 'La riga 3 è chiusa.')   a function that gives a plain sentence (`saidAlways` for a constant): the answer finds the Italian
 *
 * Asked, in the folders of DONE below (a ratchet: a folder is added when its last sentence has its Italian, and never leaves): every `new …Error('…')`,
 * every `refuse(…, '…')` and every `{ path | code | fix | column, message: '…' }` that is written out in the file. Not seen: a sentence that comes out of a
 * function or a constant.
 *
 * And everywhere: ONE Italian for one "not found" (THE SAME ANSWER FOR WHAT IS HIDDEN). Something that another customer owns is answered with the words of
 * something that does not exist; two Italians for one English sentence, or one with and one without, would tell them apart. So in one folder an English
 * sentence that says that a thing is not there has the same Italian at each of its places, or none has it. The usual ones ("Order not found.") stand in one list,
 * packages/factory-domain/src/core/not-found.ts: the answer takes the Italian there, whatever the place gives, so nothing is written where they are thrown. A
 * NotFoundError with a sentence of its own, outside the list, is asked over the whole API: a door of one folder often calls another.
 *
 * And everywhere: THE ITALIAN SAYS NO MORE THAN THE ENGLISH. The answer finds an Italian sentence by its English one, for everybody on this server. A name,
 * a number or a day that only the Italian has would reach the next reader of the same English. So each value in a `${…}` of the Italian stands in one of the
 * English sentence too (less is fine), and so does each number that is written out.
 *
 * Italian: short and simple, as a good colleague says it, with what to do next. The portal says "voi", the office and the floor "tu".
 *
 * Run:  node scripts/factory/check-refusals-both.mjs                       the guard; exit 1 on any fault
 *       node scripts/factory/check-refusals-both.mjs --count               how many sentences are left, by folder
 *       node scripts/factory/check-refusals-both.mjs --list <regexp> <file.tsv>    each sentence of these paths once: number, kind, place, English
 *       node scripts/factory/check-refusals-both.mjs --put <regexp> <file.tsv>     puts in the Italian of <file.tsv>.it: lines "number<TAB>Italian"; `${…}` as
 *                                                                                  in the English; a line that begins with "=" is code (a ? 'x' : 'y')
 *       … --list-plain, --put-plain                                                the same for the plain sentences of functions and constants (not asked by the
 *                                                                                  guard: some are for a paper, a mail or the log; leave those out of the .it)
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

/** The folders (or files) where every refusal has both languages. */
export const DONE = [
  'apps/factory-api/src/modules/compliance/',
  'apps/factory-api/src/modules/costing/',
  'apps/factory-api/src/modules/insights/dashboards/',
  'apps/factory-api/src/modules/insights/digest/',
  'apps/factory-api/src/modules/insights/facts/',
  'apps/factory-api/src/modules/insights/kpis/',
  'apps/factory-api/src/modules/insights/sales-reports/',
  'apps/factory-api/src/modules/insights/sources/',
  'apps/factory-api/src/modules/inventory/bin-moves/',
  'apps/factory-api/src/modules/inventory/counts-depth/',
  'apps/factory-api/src/modules/inventory/counts/',
  'apps/factory-api/src/modules/inventory/deliveries/',
  'apps/factory-api/src/modules/inventory/door-notes/',
  'apps/factory-api/src/modules/inventory/finished/',
  'apps/factory-api/src/modules/inventory/hides/',
  'apps/factory-api/src/modules/inventory/issue/',
  'apps/factory-api/src/modules/inventory/kits/',
  'apps/factory-api/src/modules/inventory/ledger/',
  'apps/factory-api/src/modules/inventory/locations-depth/',
  'apps/factory-api/src/modules/inventory/locations/',
  'apps/factory-api/src/modules/inventory/lots-depth/',
  'apps/factory-api/src/modules/inventory/low-stock/',
  'apps/factory-api/src/modules/inventory/opening/importer.ts',
  'apps/factory-api/src/modules/inventory/pick-lists/',
  'apps/factory-api/src/modules/inventory/posting/',
  'apps/factory-api/src/modules/inventory/putaway/',
  'apps/factory-api/src/modules/inventory/receipts/',
  'apps/factory-api/src/modules/inventory/receipts/hide-list.ts',
  'apps/factory-api/src/modules/inventory/receiving/',
  'apps/factory-api/src/modules/inventory/reception-report/',
  'apps/factory-api/src/modules/inventory/remnants/',
  'apps/factory-api/src/modules/inventory/reports/',
  'apps/factory-api/src/modules/inventory/reservations/',
  'apps/factory-api/src/modules/inventory/rolls/',
  'apps/factory-api/src/modules/inventory/stock-now/',
  'apps/factory-api/src/modules/inventory/stock/',
  'apps/factory-api/src/modules/inventory/substitutions/',
  'apps/factory-api/src/modules/inventory/tasks/',
  'apps/factory-api/src/modules/inventory/trace/',
  'apps/factory-api/src/modules/inventory/transfers/',
  'apps/factory-api/src/modules/inventory/unplanned/',
  'apps/factory-api/src/modules/inventory/why/',
  'apps/factory-api/src/modules/parties/',
  'apps/factory-api/src/modules/parties/importer.ts',
  'apps/factory-api/src/modules/payments/online/',
  'apps/factory-api/src/modules/people/',
  'apps/factory-api/src/modules/people/clock/',
  'apps/factory-api/src/modules/planning/',
  'apps/factory-api/src/modules/planning/settings/importer.ts',
  'apps/factory-api/src/modules/plant/',
  'apps/factory-api/src/modules/plant/jobs/',
  'apps/factory-api/src/modules/plant/machines/import.ts',
  'apps/factory-api/src/modules/plant/requests/',
  'apps/factory-api/src/modules/product/',
  'apps/factory-api/src/modules/product/compliance/',
  'apps/factory-api/src/modules/product/projects/',
  'apps/factory-api/src/modules/production/baskets/',
  'apps/factory-api/src/modules/production/boards/',
  'apps/factory-api/src/modules/production/brand-portal/',
  'apps/factory-api/src/modules/production/bundles/',
  'apps/factory-api/src/modules/production/calls/',
  'apps/factory-api/src/modules/production/chains/',
  'apps/factory-api/src/modules/production/cutissue/',
  'apps/factory-api/src/modules/production/cutting/',
  'apps/factory-api/src/modules/production/departments/',
  'apps/factory-api/src/modules/production/floornotes/',
  'apps/factory-api/src/modules/production/guards/',
  'apps/factory-api/src/modules/production/labour/',
  'apps/factory-api/src/modules/production/notes/',
  'apps/factory-api/src/modules/production/now/',
  'apps/factory-api/src/modules/production/onbehalf/',
  'apps/factory-api/src/modules/production/repair/',
  'apps/factory-api/src/modules/production/rework/',
  'apps/factory-api/src/modules/production/scans/',
  'apps/factory-api/src/modules/production/scrap/',
  'apps/factory-api/src/modules/production/serials/',
  'apps/factory-api/src/modules/production/supervisor/',
  'apps/factory-api/src/modules/production/terminal/',
  'apps/factory-api/src/modules/purchasing/',
  'apps/factory-api/src/modules/purchasing/confirm/',
  'apps/factory-api/src/modules/purchasing/portal-jobs/',
  'apps/factory-api/src/modules/purchasing/portal-orders/',
  'apps/factory-api/src/modules/purchasing/portal-profile/',
  'apps/factory-api/src/modules/purchasing/ship-notices/',
  'apps/factory-api/src/modules/quality/',
  'apps/factory-api/src/modules/safety/calendar/calendar.ts',
  'apps/factory-api/src/modules/safety/calendar/deadlines.ts',
  'apps/factory-api/src/modules/safety/chemicals/',
  'apps/factory-api/src/modules/safety/health/',
  'apps/factory-api/src/modules/safety/incidents/',
  'apps/factory-api/src/modules/safety/organisation/',
  'apps/factory-api/src/modules/safety/ppe/',
  'apps/factory-api/src/modules/safety/records/',
  'apps/factory-api/src/modules/safety/risk/',
  'apps/factory-api/src/modules/safety/rolesheets/',
  'apps/factory-api/src/modules/safety/training/',
  'apps/factory-api/src/modules/sales/change-requests/',
  'apps/factory-api/src/modules/sales/customer-file-asks/',
  'apps/factory-api/src/modules/sales/line-asks/',
  'apps/factory-api/src/modules/sales/measure-link/',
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
  'apps/factory-api/src/modules/shipping/tracking-link/',
  'apps/factory-api/src/platform/abuse/',
  'apps/factory-api/src/platform/admin/alone/',
  'apps/factory-api/src/platform/admin/connections/',
  'apps/factory-api/src/platform/admin/errors/',
  'apps/factory-api/src/platform/admin/jobs/',
  'apps/factory-api/src/platform/admin/new-company/',
  'apps/factory-api/src/platform/admin/org/',
  'apps/factory-api/src/platform/admin/parts/',
  'apps/factory-api/src/platform/admin/rules/',
  'apps/factory-api/src/platform/admin/security/',
  'apps/factory-api/src/platform/admin/settings/',
  'apps/factory-api/src/platform/admin/setup/',
  'apps/factory-api/src/platform/alerts/',
  'apps/factory-api/src/platform/approvals-out/',
  'apps/factory-api/src/platform/approvals/',
  'apps/factory-api/src/platform/audit/',
  'apps/factory-api/src/platform/auth/',
  'apps/factory-api/src/platform/branding/',
  'apps/factory-api/src/platform/calendars/',
  'apps/factory-api/src/platform/currency/',
  'apps/factory-api/src/platform/documents/',
  'apps/factory-api/src/platform/email-in/',
  'apps/factory-api/src/platform/email-out/delivery-status/',
  'apps/factory-api/src/platform/email-out/delivery/',
  'apps/factory-api/src/platform/email-out/digest/',
  'apps/factory-api/src/platform/email-out/mailbox/',
  'apps/factory-api/src/platform/email-out/mis-send/',
  'apps/factory-api/src/platform/exports/sources/',
  'apps/factory-api/src/platform/fields/importer.ts',
  'apps/factory-api/src/platform/files/markup/',
  'apps/factory-api/src/platform/files/multipart/',
  'apps/factory-api/src/platform/files/preview/',
  'apps/factory-api/src/platform/files/required/',
  'apps/factory-api/src/platform/files/versions/',
  'apps/factory-api/src/platform/floor-sync/',
  'apps/factory-api/src/platform/imports/',
  'apps/factory-api/src/platform/inbound/',
  'apps/factory-api/src/platform/links/',
  'apps/factory-api/src/platform/list-filters/',
  'apps/factory-api/src/platform/local/',
  'apps/factory-api/src/platform/notifications/',
  'apps/factory-api/src/platform/numbering/',
  'apps/factory-api/src/platform/overrides/',
  'apps/factory-api/src/platform/portal/',
  'apps/factory-api/src/platform/print/direct/',
  'apps/factory-api/src/platform/print/layouts/',
  'apps/factory-api/src/platform/privacy/',
  'apps/factory-api/src/platform/reasons/',
  'apps/factory-api/src/platform/shares/',
  'apps/factory-api/src/platform/shell/',
  'apps/factory-api/src/platform/tasks/',
  'apps/factory-api/src/platform/templates/',
  'apps/factory-api/src/platform/threads/',
  'apps/factory-api/src/platform/timers/',
  'apps/factory-api/src/platform/views/bulk/targets/',
  'apps/factory-api/src/platform/views/defaults/',
  'packages/factory-domain/src/approvals-out/',
  'packages/factory-domain/src/approvals/',
  'packages/factory-domain/src/auth/floor/',
  'packages/factory-domain/src/auth/partners/',
  'packages/factory-domain/src/auth/password/',
  'packages/factory-domain/src/auth/portal/',
  'packages/factory-domain/src/auth/roles/',
  'packages/factory-domain/src/auth/sessions/',
  'packages/factory-domain/src/auth/totp/',
  'packages/factory-domain/src/branding/',
  'packages/factory-domain/src/calendars/',
  'packages/factory-domain/src/compliance/',
  'packages/factory-domain/src/costing/',
  'packages/factory-domain/src/documents/',
  'packages/factory-domain/src/email/',
  'packages/factory-domain/src/fields/',
  'packages/factory-domain/src/files/',
  'packages/factory-domain/src/imports/',
  'packages/factory-domain/src/insights-digest/',
  'packages/factory-domain/src/insights/',
  'packages/factory-domain/src/inventory/bin-moves/',
  'packages/factory-domain/src/inventory/counts-depth/',
  'packages/factory-domain/src/inventory/counts/',
  'packages/factory-domain/src/inventory/deliveries/',
  'packages/factory-domain/src/inventory/hides/',
  'packages/factory-domain/src/inventory/issue/',
  'packages/factory-domain/src/inventory/kits/',
  'packages/factory-domain/src/inventory/ledger/',
  'packages/factory-domain/src/inventory/locations-depth/',
  'packages/factory-domain/src/inventory/locations/',
  'packages/factory-domain/src/inventory/locations/importer.ts',
  'packages/factory-domain/src/inventory/lots-depth/',
  'packages/factory-domain/src/inventory/low-stock/',
  'packages/factory-domain/src/inventory/opening/',
  'packages/factory-domain/src/inventory/opening/importer.ts',
  'packages/factory-domain/src/inventory/overrides/',
  'packages/factory-domain/src/inventory/pick-lists/',
  'packages/factory-domain/src/inventory/posting/',
  'packages/factory-domain/src/inventory/putaway/',
  'packages/factory-domain/src/inventory/receipts/',
  'packages/factory-domain/src/inventory/receipts/hide-list.ts',
  'packages/factory-domain/src/inventory/reception-report/',
  'packages/factory-domain/src/inventory/remnants/',
  'packages/factory-domain/src/inventory/reports/',
  'packages/factory-domain/src/inventory/reservations/',
  'packages/factory-domain/src/inventory/rolls/',
  'packages/factory-domain/src/inventory/stock-now/',
  'packages/factory-domain/src/inventory/stock/',
  'packages/factory-domain/src/inventory/substitutions/',
  'packages/factory-domain/src/inventory/tasks/',
  'packages/factory-domain/src/inventory/trace/',
  'packages/factory-domain/src/inventory/transfers/',
  'packages/factory-domain/src/inventory/unplanned/',
  'packages/factory-domain/src/inventory/warehouse/',
  'packages/factory-domain/src/inventory/why/',
  'packages/factory-domain/src/links/',
  'packages/factory-domain/src/notifications/',
  'packages/factory-domain/src/numbering/',
  'packages/factory-domain/src/org/',
  'packages/factory-domain/src/parties/',
  'packages/factory-domain/src/parties/importer.ts',
  'packages/factory-domain/src/people/attendance/',
  'packages/factory-domain/src/people/by-customer/',
  'packages/factory-domain/src/people/clock/',
  'packages/factory-domain/src/people/close/',
  'packages/factory-domain/src/people/earnings/',
  'packages/factory-domain/src/people/efficiency/',
  'packages/factory-domain/src/people/employees/',
  'packages/factory-domain/src/people/events.ts',
  'packages/factory-domain/src/people/everybody/',
  'packages/factory-domain/src/people/leavers/',
  'packages/factory-domain/src/people/limits/',
  'packages/factory-domain/src/people/myday/',
  'packages/factory-domain/src/people/overtime/',
  'packages/factory-domain/src/people/payroll/',
  'packages/factory-domain/src/people/piecerates/',
  'packages/factory-domain/src/people/privacy/',
  'packages/factory-domain/src/people/reports/',
  'packages/factory-domain/src/people/schemes/rules.ts',
  'packages/factory-domain/src/people/shifts/',
  'packages/factory-domain/src/people/skills/',
  'packages/factory-domain/src/people/structure/',
  'packages/factory-domain/src/people/teams/',
  'packages/factory-domain/src/people/units/',
  'packages/factory-domain/src/planning/',
  'packages/factory-domain/src/planning/settings/importer.ts',
  'packages/factory-domain/src/plant/',
  'packages/factory-domain/src/plant/importer.ts',
  'packages/factory-domain/src/plant/jobs/',
  'packages/factory-domain/src/plant/requests/',
  'packages/factory-domain/src/portal/',
  'packages/factory-domain/src/privacy/',
  'packages/factory-domain/src/product/',
  'packages/factory-domain/src/product/compliance/',
  'packages/factory-domain/src/production-brand/',
  'packages/factory-domain/src/production/baskets/',
  'packages/factory-domain/src/production/boards/',
  'packages/factory-domain/src/production/bundles/',
  'packages/factory-domain/src/production/calls/',
  'packages/factory-domain/src/production/cutissue/',
  'packages/factory-domain/src/production/cutting/',
  'packages/factory-domain/src/production/departments/',
  'packages/factory-domain/src/production/floornotes/',
  'packages/factory-domain/src/production/labour/',
  'packages/factory-domain/src/production/now/',
  'packages/factory-domain/src/production/onbehalf/',
  'packages/factory-domain/src/production/repair/',
  'packages/factory-domain/src/production/rework/',
  'packages/factory-domain/src/production/scrap/',
  'packages/factory-domain/src/purchasing/',
  'packages/factory-domain/src/purchasing/confirm/',
  'packages/factory-domain/src/purchasing/portal-jobs/',
  'packages/factory-domain/src/purchasing/portal-orders/',
  'packages/factory-domain/src/purchasing/portal-profile/',
  'packages/factory-domain/src/purchasing/ship-notices/',
  'packages/factory-domain/src/quality/amendments/',
  'packages/factory-domain/src/quality/aql/',
  'packages/factory-domain/src/quality/capa/',
  'packages/factory-domain/src/quality/complaints/',
  'packages/factory-domain/src/quality/defects/',
  'packages/factory-domain/src/quality/final/',
  'packages/factory-domain/src/quality/holds/',
  'packages/factory-domain/src/quality/incoming/',
  'packages/factory-domain/src/quality/inprocess/',
  'packages/factory-domain/src/quality/inspection-docs/',
  'packages/factory-domain/src/quality/lab/',
  'packages/factory-domain/src/quality/ncr/',
  'packages/factory-domain/src/quality/plans/',
  'packages/factory-domain/src/quality/problems/',
  'packages/factory-domain/src/quality/queue/',
  'packages/factory-domain/src/quality/reports/',
  'packages/factory-domain/src/quality/rules/',
  'packages/factory-domain/src/quality/triggers/',
  'packages/factory-domain/src/reasons/',
  'packages/factory-domain/src/reminders/',
  'packages/factory-domain/src/safety/',
  'packages/factory-domain/src/safety/incidents/',
  'packages/factory-domain/src/safety/ppe/',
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
  'packages/factory-domain/src/tasks/',
  'packages/factory-domain/src/templates/',
  'packages/factory-domain/src/threads/',
  'packages/factory-domain/src/views/',
]

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const TREES = ['apps/factory-api/src', 'packages/factory-domain/src']
/** Errors that take the Italian as their second word. */
const PLAIN = new Set(['ConflictError', 'ForbiddenError', 'NotFoundError', 'InvalidStateError', 'UnauthenticatedError'])
/** Errors for a programmer, or of another server: no person reads them. */
const FOR_US = new Set(['Error', 'RangeError', 'TypeError', 'ProviderError', 'ApiError', 'NoSenderError', 'MailNotGoneError', 'BrandEventWallError', 'DryRunWriteError', 'ImporterDefinitionError'])
const HELPER = /^(refuse|refused|refusal|fail|deny|reject|conflict|invalid|stop|block)$/

const literal = (node) => ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)
/** Words a person reads: two of them at least, with a beginning (`'option effect'` and `'BOM line'` are pieces that a helper puts into its own sentence). */
const sentence = (node) => node !== undefined && literal(node) && / /.test(node.getText()) && /[A-Za-z]{2,}[ '’]/.test(node.getText()) && !/^[`'"]([a-z]|[A-Z]+ [a-z]+[`'"]$)/.test(node.getText())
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
    const missing = name === 'NotFoundError' ? args[0] : name === 'DomainError' && /not_found/.test(args[0]?.getText() ?? '') ? args[1] : undefined
    if (missing) {
      const oneOf = (one) => (ts.isConditionalExpression(one) ? [...oneOf(one.whenTrue), ...oneOf(one.whenFalse)] : [one])
      if (oneOf(missing).every(inList)) return
    }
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
    // The second one may be a choice of two: one job, two or more.
    const spoken = args.filter((arg) => sentence(arg) || (ts.isConditionalExpression(arg) && sentence(arg.whenTrue) && sentence(arg.whenFalse)))
    if (said.length === 1 && spoken.length === 1 && !both(node.getText())) add('helper', said[0], { name: node.expression.text })
  }
  const issue = (node) => {
    const names = new Map(node.properties.map((property) => [property.name?.getText(), property]))
    const message = names.get('message')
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

/** The English sentences of the list of one file (core/not-found.ts): their Italian stands there. */
export function listOf(text) {
  const found = new Set()
  const visit = (node) => {
    if (ts.isPropertyAssignment(node) && ts.isStringLiteral(node.name) && ts.isStringLiteral(node.initializer)) found.add(node.name.text)
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile('not-found.ts', text, ts.ScriptTarget.Latest, true))
  return found
}
const LIST = listOf(readFileSync(join(ROOT, 'packages/factory-domain/src/core/not-found.ts'), 'utf8'))
/** The sentence stands in the list ("Not found." alone is said by the code of the answer), or is the one of every `what` (`${what} not found.`: each name is looked up when it is said). */
const inList = (node) => (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? LIST.has(node.text) || node.text === 'Not found.' : /^`\$\{\w+(\[\w+\])?\} not found\.`$/.test(node.getText()))

const HIDES = /\bnot found\b|\bno such\b|\bis gone\b|\b(cannot|do not|you can) see\b|\bunknown\b|\bdoes not exist\b|\bis not (here|there|known)\b|\bnot open\b|^.Not (an?|one|the) /i
/** Every sentence of a file that says that a thing is not there: the English one, and its Italian beside it (null: none). */
export function notThere(file, text) {
  if (!HIDES.test(text) && !/Not (an?|one|the) /.test(text)) return []
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const found = []
  const words = (node) => node.getText().slice(1, -1)
  const visit = (node) => {
    if (!literal(node)) return ts.forEachChild(node, visit)
    if (inList(node)) return
    if (!HIDES.test(node.getText()) || !/[.!?][`'"]$/.test(node.getText())) return
    const place = node.parent
    // Nothing given back: a value would stop the walk through the file.
    const add = (it) => void found.push({ file, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, en: words(node), it, thrown: ts.isNewExpression(place) && place.expression.getText() === 'NotFoundError' })
    if (ts.isPropertyAssignment(place)) {
      const field = place.name.getText()
      const beside = (name) => place.parent.properties.find((one) => ts.isPropertyAssignment(one) && one.name.getText() === name)?.initializer
      if (field === 'it' || field === 'messageIt') return
      const it = beside(field === 'message' ? 'messageIt' : 'it')
      if (it) return literal(it) ? add(words(it)) : undefined
      return field === 'message' ? add(null) : undefined
    }
    if (!ts.isCallExpression(place) && !ts.isNewExpression(place)) return
    const after = place.arguments.slice(place.arguments.indexOf(node) + 1)
    const it = after.find((one) => sentence(one)) ?? after.filter(ts.isObjectLiteralExpression).flatMap((one) => one.properties).find((one) => ts.isPropertyAssignment(one) && one.name.getText() === 'it')?.initializer
    if (it) return literal(it) ? add(words(it)) : undefined
    // An issue beside it that says the same sentence speaks for both.
    if (after.some((one) => one.getText().includes(node.getText()) || /\bwords\b|\bit\b|IT\b/.test(one.getText()))) return
    if (/Error$/.test(place.expression.getText()) || HELPER.test(place.expression.getText())) add(null)
  }
  visit(source)
  return found
}
/** The sentences of one folder (or of all: `everywhere`) that say in two ways that a thing is not there. */
export function toldApart(places, everywhere = false) {
  const byWords = new Map()
  for (const one of places) {
    const parts = one.file.split('/')
    const key = `${everywhere ? '' : parts.slice(0, one.file.startsWith('apps/') ? 6 : 5).join('/')}\n${one.en}`
    byWords.set(key, [...(byWords.get(key) ?? []), one])
  }
  return [...byWords.values()].filter((all) => new Set(all.map((one) => one.it)).size > 1)
}

/** The values that the `${…}` of a sentence hold, by their names: `${withUnit(line.quantity, line.uom, 'it')}` holds line, quantity and uom. */
const NO_VALUE = /^(words|it|en|message|length|replace|slice|split|reverse|join|map|sort|filter|at|find|some|every|get|has|includes|concat|trim|toString|toFixed|toLocaleString|toLowerCase|toUpperCase|String|Number|Math|abs|max|min|decimalText|decimalOf|withUnit|unitShort|unitList|bothOf|said|undefined)$/
const valuesOf = (node) => {
  const values = new Set()
  const visit = (one) => {
    if (ts.isIdentifier(one) && !NO_VALUE.test(one.text)) values.add(one.text)
    ts.forEachChild(one, visit)
  }
  if (ts.isTemplateExpression(node)) for (const span of node.templateSpans) visit(span.expression)
  return values
}
/** The numbers that a sentence writes out itself. */
const numbersOf = (node) => new Set((ts.isTemplateExpression(node) ? [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join(' ') : node.text).match(/\d+/g)?.map(Number) ?? [])
/** The pairs of a file whose Italian says more than its English. */
export function saysMore(file, text) {
  if (!/\b(inWords|inBoth|said|saidAlways|joinedCheck)\(|Error\(|\ben:/.test(text)) return []
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const found = []
  const compare = (en, it) => {
    if (!en || !it) return
    if (ts.isConditionalExpression(en) && ts.isConditionalExpression(it)) return void [compare(en.whenTrue, it.whenTrue), compare(en.whenFalse, it.whenFalse)]
    if (!literal(en) || !literal(it) || en.text === it.text) return
    const values = valuesOf(en)
    const numbers = numbersOf(en)
    const more = [...[...valuesOf(it)].filter((value) => !values.has(value)), ...[...numbersOf(it)].filter((number) => !numbers.has(number))]
    if (more.length > 0) found.push({ file, line: source.getLineAndCharacterOfPosition(it.getStart()).line + 1, more, en: en.getText() })
  }
  const visit = (node) => {
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const args = [...(node.arguments ?? [])]
      const words = (arg) => sentence(arg) || (ts.isConditionalExpression(arg) && (sentence(arg.whenTrue) || sentence(arg.whenFalse)))
      const said = args.filter(words)
      // The second sentence may be English too: what to do next.
      if (said.length === 2 && !/\b(the|is|it|its|to|of|for|by hand|instead|only|if)\b/i.test(said[1].getText().replace(/\$\{[^}]*\}/g, ''))) compare(said[0], said[1])
    } else if (ts.isObjectLiteralExpression(node)) {
      const of = (name) => node.properties.find((one) => ts.isPropertyAssignment(one) && one.name.getText() === name)?.initializer
      compare(of('en'), of('it'))
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

/** The plain sentences of a file: what a function returns, a constant, an argument, a field that is no issue. `name`: the function it stands in. */
export function plainOnly(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const taken = new Set(englishOnly(file, text).map((one) => one.at))
  const found = []
  const whole = (node) => /^[`'"](\$\{|[A-Z“"«])/.test(node.getText()) && (node.getText().match(/ /g) ?? []).length >= 2 && /[.!?:)…][`'"]$/.test(node.getText())
  const visit = (node) => {
    if (!literal(node)) return ts.forEachChild(node, visit)
    if (!whole(node) || taken.has(node.getEnd())) return
    let at = node
    while (ts.isConditionalExpression(at.parent) || ts.isParenthesizedExpression(at.parent) || (ts.isBinaryExpression(at.parent) && at.parent.operatorToken.getText() === '??')) at = at.parent
    const place = at.parent
    const field = ts.isPropertyAssignment(place) ? place.name.getText() : null
    const called = ts.isCallExpression(place) || ts.isNewExpression(place) ? place.expression.getText() : null
    // Said in both already, or beside its Italian, or for nobody who is refused.
    if (called && (/^(inWords|inBoth|said|saidAlways|joinedCheck|describe|it)$/.test(called) || /Error$|\.(info|warn|error|describe)$/.test(called) || place.arguments.filter((one) => one !== at && sentence(one)).length > 0)) return
    if (field && (/^(en|it|enText|description|label|changeNote|messageIt)$/.test(field) || place.parent.properties.some((one) => /^(it|words|messageIt)$/.test(one.name?.getText() ?? '')))) return
    if (!field && !called && !ts.isReturnStatement(place) && !ts.isArrowFunction(place) && !ts.isVariableDeclaration(place) && !ts.isArrayLiteralExpression(place)) return
    let name = ''
    let inside = false
    for (let up = node.parent; up; up = up.parent) {
      if (ts.isFunctionLike(up)) inside = true
      if (!name && ts.isFunctionDeclaration(up)) name = up.name?.text ?? ''
      if (!name && ts.isVariableDeclaration(up)) name = up.name.getText()
    }
    found.push({ file, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, kind: field ? `field:${field}` : called ? `call:${called.slice(0, 30)}` : inside ? 'plain' : 'constant', name, en: node.getText(), at: node.getEnd(), from: node.getStart(), call: inside ? 'said' : 'saidAlways' })
  }
  visit(source)
  return found
}

/** The file with the Italian of its plain sentences. */
export function withPlainItalian(file, text, italian) {
  const asked = plainOnly(file, text).filter((one) => italian.has(one.en))
  const done = written(text, asked.map((one) => [one.from, one.at, `${one.call}(${one.en}, ${quoted(italian.get(one.en))})`]))
  const own = asked.length > 0 && /\b(const|let|function) said\b/.test(text)
  return { text: [...new Set(asked.map((one) => one.call))].reduce((all, name) => asksFor(name, file, all), done), put: asked.length, look: own ? [`${file} has a "said" of its own: give that one another name`] : [] }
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
    } else if (one.kind === 'own') look.push(`${file}:${one.line} ${one.name}: not put in, do it by hand`)
    else if (one.name === 'ValidationError') edits.push([one.end, one.end, `${one.args === 1 ? ', []' : ''}, ${last}`])
    else if (one.name === 'DomainError') edits.push([one.end, one.end, `${one.args === 2 ? ', undefined' : ''}, ${one.unless ? `${one.unless} ? undefined : ` : ''}{ en: ${one.en}, it: ${code} }`])
    else edits.push([one.end, one.end, `, ${last}`])
  }
  if (words && (/\b(const|let|function) inWords\b/.test(text) || /import [^\n]*\binWords\b[^\n]*from '\.[^\n]*(?<!core\/errors)'/.test(text))) look.push(`${file} has an "inWords" of its own: give that one another name`)
  const done = written(text, edits)
  return { text: words ? asksFor('inWords', file, done) : done, put: edits.length, look }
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
  if (/^--(list|put)(-plain)?$/.test(mode ?? '')) {
    const find = mode.endsWith('-plain') ? plainOnly : englishOnly
    const putIn = mode.endsWith('-plain') ? withPlainItalian : withItalian
    const asked = files.filter((file) => new RegExp(pattern).test(file))
    if (mode.startsWith('--list')) {
      const once = new Map()
      for (const file of asked) for (const one of find(file, read(file))) once.set(one.en, [...(once.get(one.en) ?? []), one])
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
      const after = putIn(file, before, italian)
      put += after.put
      for (const line of after.look) console.log(`  look: ${line}`)
      if (after.text !== before) writeFileSync(join(ROOT, file), after.text)
    }
    console.log(`${put} place(s) have their Italian now`)
    return 0
  }
  const faults = files.filter((file) => DONE.some((folder) => file.startsWith(folder))).flatMap((file) => englishOnly(file, read(file)))
  for (const one of faults) console.error(`${one.file}:${one.line} — refuses in English only: ${one.en.slice(0, 160)}`)
  const hidden = files.flatMap((file) => notThere(file, read(file)))
  const inFolder = toldApart(hidden)
  const seen = new Set(inFolder.map((all) => all[0].en))
  const apart = [...inFolder, ...toldApart(hidden.filter((one) => one.thrown), true).filter((all) => !seen.has(all[0].en))]
  for (const all of apart) console.error(`"${all[0].en}" has more than one answer in Italian, so it tells a hidden thing from one that is not there:\n${all.map((one) => `    ${one.file}:${one.line} — ${one.it ?? '(none)'}`).join('\n')}`)
  if (apart.length > 0) console.error(`check-refusals-both: ${apart.length} sentence(s) of a hidden thing with two answers: give every place the same Italian, or put it into core/not-found.ts`)
  if (faults.length > 0) console.error(`check-refusals-both: ${faults.length} refusal(s) without Italian in a folder that has both (how: the head of this script)`)
  const more = files.flatMap((file) => saysMore(file, read(file)))
  for (const one of more) console.error(`${one.file}:${one.line} — the Italian holds what the English does not (${one.more.join(', ')}): ${one.en.slice(0, 140)}`)
  if (more.length > 0) console.error(`check-refusals-both: ${more.length} sentence(s) that say more in Italian: the answer finds them by the English one, for everybody`)
  if (faults.length + apart.length + more.length === 0) console.log(`check-refusals-both: ok (${DONE.length} folder(s) refuse in both languages)`)
  return faults.length + apart.length + more.length > 0 ? 1 : 0
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(run(process.argv.slice(2)))
