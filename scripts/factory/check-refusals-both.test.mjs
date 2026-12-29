import assert from 'node:assert/strict'
import { test } from 'node:test'
import { englishOnly, listOf, notThere, plainOnly, saysMore, toldApart, withItalian, withPlainItalian } from './check-refusals-both.mjs'

const FILE = 'apps/factory-api/src/modules/made-up/act.ts'
const kinds = (text) => englishOnly(FILE, text).map((one) => one.kind)
const put = (text, en, it) => withItalian(FILE, text, new Map([[en, it]])).text

test('finds a refusal with one language, in each of its forms', () => {
  assert.deepEqual(kinds("throw new ConflictError('It is closed.')"), ['error'])
  assert.deepEqual(kinds("throw new ValidationError('It is closed.', [{ path: 'body/day', message: 'Not a day.' }])"), ['error', 'issue'])
  assert.deepEqual(kinds("throw new MadeUpRefusedError('CLOSED', 'It is closed.')"), ['own'])
  assert.deepEqual(kinds("refuse('It is closed.')"), ['helper'])
  assert.deepEqual(kinds("throw new ForbiddenError(all ? 'Only for all.' : undefined)"), ['error'])
  assert.deepEqual(kinds("const row = { column: 'size', message: 'No such size.' }"), ['issue'])
  assert.deepEqual(kinds("const stop = { code: 'CLOSED', message: open ? 'It is open.' : 'It is closed.' }"), ['issue'])
})

test('leaves alone what has both, a word for a programmer, and an issue without a sentence', () => {
  assert.deepEqual(kinds("throw new ConflictError('It is closed.', 'È chiuso.')"), [])
  assert.deepEqual(kinds("throw new ValidationError('It is closed.', [{ path: 'x', ...inWords('It is closed.', 'È chiuso.') }])"), [])
  assert.deepEqual(kinds("throw new Error('Never happens here.')"), [])
  assert.deepEqual(kinds("const issue = { path: 'x', message: 'Required.' }"), [])
  assert.deepEqual(kinds("throw invalid('option effect', problems)"), [])
  assert.deepEqual(kinds("const issue = { path: 'x', message: refusal.message }"), [])
})

test('a hidden thing is answered as one that is not there', () => {
  const apart = (...texts) => toldApart(texts.flatMap((text, index) => notThere(`apps/factory-api/src/modules/made-up/folder/act${index}.ts`, text))).length
  const one = "throw new NotFoundError('Made-up order not found.', 'L’ordine non si trova.')"
  assert.equal(apart(one, one, "const issue = { path: 'x', ...inWords('Made-up order not found.', 'L’ordine non si trova.') }"), 0)
  assert.equal(apart(one, "throw new NotFoundError('Made-up order not found.')"), 1)
  assert.equal(apart(`${one}; ${one}; throw new NotFoundError('Made-up order not found.')`), 1)
  assert.equal(apart(one, "throw new NotFoundError('Made-up order not found.', 'Questo ordine non c’è.')"), 1)
  assert.equal(apart(one, "const issue = { path: 'x', message: 'Made-up order not found.' }"), 1)
  assert.equal(apart(one, "throw new NotFoundError('Made-up line not found.')", "throw new DomainError('not_found', 'Made-up order not found.', undefined, { en: 'Made-up order not found.', it: 'L’ordine non si trova.' })"), 0)
})

test('the usual ones stand in one list: nothing is asked where they are thrown, and a sentence outside it is asked everywhere', () => {
  assert.deepEqual([...listOf("/** x */\nconst NOT_FOUND = Object.freeze({\n  'Order not found.': 'L’ordine non si trova.',\n})")], ['Order not found.'])
  assert.deepEqual(kinds("throw new NotFoundError('Order not found.')"), [])
  assert.deepEqual(kinds('throw new NotFoundError(`${what} not found.`)'), [])
  assert.deepEqual(kinds("throw new NotFoundError(serial ? 'Serial not found.' : 'Batch not found.')"), [])
  assert.deepEqual(kinds("throw new NotFoundError(scan ? 'Scan not found.' : bundle ? 'Bundle not found.' : 'Order not found.')"), [])
  assert.deepEqual(kinds("throw new NotFoundError('Made-up order not found.')"), ['error'])
  assert.equal(notThere(FILE, "throw new NotFoundError('Order not found.', 'Altro.')").length, 0)
  const places = ['sales', 'production'].flatMap((area, index) => notThere(`apps/factory-api/src/modules/${area}/made-up/act.ts`, `throw new NotFoundError('Made-up order not found.'${index ? ", 'Non c’è.'" : ''})`))
  assert.equal(toldApart(places).length, 0)
  assert.equal(toldApart(places, true).length, 1)
})

test('the Italian says no more than the English', () => {
  const more = (text) => saysMore(FILE, text).map((one) => one.more.join())
  assert.deepEqual(more("throw new ConflictError('This lot is taken.', `Questo lotto è di ${owner.name}.`)"), ['owner,name'])
  assert.deepEqual(more("const a = said('This lot is taken.', 'Questo lotto è preso: ne restano 12.')"), ['12'])
  assert.deepEqual(more("const a = { en: 'It is held.', it: `È fermo dal ${day}.` }"), ['day'])
  assert.deepEqual(more("const a = inWords(open ? 'It is open.' : 'It is closed.', open ? 'È aperto.' : `È chiuso da ${who}.`)"), ['who'])
  // Less, the same value in another form, and an English word for what to do next are no fault.
  assert.deepEqual(more("const a = inWords(`Lot ${lot.code} is ${lot.status.toLowerCase()} at 08:00.`, `Il lotto ${lot.code} è ${lot.status === 'HELD' ? 'fermo' : 'libero'} alle 8:00.`)"), [])
  assert.deepEqual(more("throw new ConflictError(`Lot ${lot.code} is with ${customer.name}.`, 'Questo lotto è di un altro.')"), [])
  assert.deepEqual(more("refuse('The stock is on the count already.', 'COUNTED', `Line ${same.seq} counts it: type its count there.`)"), [])
})

test('the plain sentence of a function or a constant', () => {
  const plain = (text) => plainOnly(FILE, text).map((one) => `${one.call} ${one.name}`)
  assert.deepEqual(plain("function closedProblem(open) { return open ? null : 'It is closed now.' }"), ['said closedProblem'])
  assert.deepEqual(plain("const CLOSED = 'It is closed now.'"), ['saidAlways CLOSED'])
  assert.deepEqual(plain("add('body/day', 'That day is over.')"), ['saidAlways '])
  assert.deepEqual(plain("const a = () => said('It is closed now.', 'Ora è chiuso.'); throw new ConflictError('It is closed now.', 'Ora è chiuso.'); log.info({}, 'It is closed now.')"), [])
  const put = withPlainItalian(FILE, "import type { Issue } from '@nexus/factory-domain/core/errors'\nconst why = (open) => (open ? null : 'It is closed now.')", new Map([["'It is closed now.'", 'Ora è chiuso.']]))
  assert.equal(put.text, "import { said, type Issue } from '@nexus/factory-domain/core/errors'\nconst why = (open) => (open ? null : said('It is closed now.', 'Ora è chiuso.'))")
})

test('puts the Italian in where it belongs, and asks for inWords once', () => {
  assert.equal(put("throw new ConflictError('It is closed.')", "'It is closed.'", 'È chiuso.'), "throw new ConflictError('It is closed.', 'È chiuso.')")
  assert.equal(put("throw new ForbiddenError(all ? 'Only for all.' : undefined)", "all ? 'Only for all.' : undefined", "=all ? 'Solo per tutti.' : undefined"), "throw new ForbiddenError(all ? 'Only for all.' : undefined, all ? 'Solo per tutti.' : undefined)")
  assert.equal(put("throw new ValidationError('It is closed.')", "'It is closed.'", 'È chiuso.'), "throw new ValidationError('It is closed.', [], 'È chiuso.')")
  assert.equal(put("throw new DomainError('conflict', 'It is closed.')", "'It is closed.'", 'È chiuso.'), "throw new DomainError('conflict', 'It is closed.', undefined, { en: 'It is closed.', it: 'È chiuso.' })")
  assert.equal(put("throw new ValidationError(one ? list[0].message : 'Not like this.', list)", "'Not like this.'", 'Così no.'), "throw new ValidationError(one ? list[0].message : 'Not like this.', list, one ? undefined : 'Così no.')")
  assert.equal(
    put("import type { Issue } from '@nexus/factory-domain/core/errors'\nconst a = { path: 'x', message: `Line ${n} is closed.` }", '`Line ${n} is closed.`', 'La riga ${n} è chiusa.'),
    "import { inWords, type Issue } from '@nexus/factory-domain/core/errors'\nconst a = { path: 'x', ...inWords(`Line ${n} is closed.`, `La riga ${n} è chiusa.`) }",
  )
})
