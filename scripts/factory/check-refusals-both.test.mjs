import assert from 'node:assert/strict'
import { test } from 'node:test'
import { carried, englishOnly, withItalian } from './check-refusals-both.mjs'

const FILE = 'apps/factory-api/src/modules/made-up/act.ts'
const kinds = (text) => englishOnly(FILE, text).map((one) => one.kind)
const put = (text, en, it) => withItalian(FILE, text, new Map([[en, it]])).text

test('finds a refusal with one language, in each of its forms', () => {
  assert.deepEqual(kinds("throw new ConflictError('It is closed.')"), ['error'])
  assert.deepEqual(kinds("throw new ValidationError('It is closed.', [{ path: 'body/day', message: 'Not a day.' }])"), ['error', 'issue'])
  assert.deepEqual(kinds("throw new MadeUpRefusedError('CLOSED', 'It is closed.')"), ['own'])
  assert.deepEqual(kinds("refuse('It is closed.')"), ['helper'])
  assert.deepEqual(kinds("const issue = { path: 'x', message: refusal.message }"), ['handed on'])
  assert.deepEqual(kinds("throw new ConflictError(refusal.message)"), ['handed on'])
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
  assert.deepEqual(kinds("const issue = { path: issue.path.join('/'), message: issue.message }"), [])
  assert.deepEqual(kinds("throw new ConflictError(error.message)"), [])
})

test('hands both languages on', () => {
  const carry = (text) => carried(FILE, `import { ConflictError } from '@nexus/factory-domain/core/errors'\n${text}`).text.split('\n')
  assert.deepEqual(carry('const list = issues.map((issue) => ({ path: `body/${issue.path}`, message: issue.message }))'), ["import { saidOf, ConflictError } from '@nexus/factory-domain/core/errors'", 'const list = issues.map((issue) => ({ path: `body/${issue.path}`, ...saidOf(issue) }))'])
  assert.equal(carry('const row = column ? { column, message: issue.message } : { message: issue.message }')[1], 'const row = column ? { column, ...saidOf(issue) } : saidOf(issue)')
  assert.equal(carry('throw new ConflictError(refusal.message)')[1], 'throw new ConflictError(refusal.message, saidOf(refusal).words?.it)')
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
