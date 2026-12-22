import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ApiError, type ApiErrorKind } from '../../../../../lib/api/errors'
import { flowWordsFor } from '../flow-words'
import { flowProblemOf } from './model'

// gh-s1-words-2 (glitch hunt 12-07, A13, E8): the band's own acts (Restrict, Give the graphics to the designer, Solved, Send the design)
// and the design desk's send say a refusal in the page's words — never the API's English — and read the page again when it moved on.
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const refusal = (kind: ApiErrorKind, code: string, path?: string) => new ApiError(kind, 409, code, 'This SalesOrder changed since it was read (version 3); it is now at version 4. Reload it and apply the change again.', null, path ? [{ path, message: 'x' }] : [])

describe('flowProblemOf', () => {
  it('each refusal its key; a moved order or a gone record reads again', () => {
    expect(flowProblemOf(refusal('conflict', 'version_conflict'), 'restrict.failed')).toEqual({ key: 'flowProblem.changed', reread: true })
    expect(flowProblemOf(refusal('conflict', 'invalid_state'), 'design.failed')).toEqual({ key: 'flowProblem.state', reread: true })
    expect(flowProblemOf(refusal('conflict', 'invalid_state', 'designer/NONE'), 'give.failed')).toEqual({ key: 'flowProblem.noDesigner', reread: false })
    expect(flowProblemOf(refusal('invalid', 'validation', 'body/fileIds/0'), 'design.failed')).toEqual({ key: 'flowProblem.fileGone', reread: true })
    expect(flowProblemOf(refusal('forbidden', 'forbidden'), 'solve.failed')).toEqual({ key: 'flowProblem.forbidden', reread: false })
    expect(flowProblemOf(refusal('not_found', 'not_found'), 'solve.failed')).toEqual({ key: 'flowProblem.gone', reread: true })
    expect(flowProblemOf(refusal('unavailable', 'unavailable'), 'give.failed')).toEqual({ key: 'give.failed', reread: false })
    expect(flowProblemOf(new Error('x'), 'design.failed')).toEqual({ key: 'design.failed', reread: false })
  })
  it('every key has words in en and it (none falls back to the key)', () => {
    for (const locale of ['en', 'it'] as const) {
      const f = flowWordsFor(locale, 'office')
      for (const key of ['changed', 'state', 'forbidden', 'gone', 'fileGone', 'noDesigner']) expect(f(`flowProblem.${key}`), `${locale} ${key}`).not.toContain('flowProblem.')
    }
  })
})

describe('the acts and their draws use it', () => {
  it('no band act keeps the API’s message; the desk neither', () => {
    const flow = read('./use-order-flow.ts')
    for (const fallback of ['solve.failed', 'design.failed', 'restrict.failed', 'give.failed']) expect(flow, fallback).toContain(`flowProblemOf(error, '${fallback}')`)
    expect(flow).not.toMatch(/error\.message : '(solve|design|restrict|give)\.failed'/)
    const desk = read('../../../../home/design-desk/DesignDeskPage.tsx')
    expect(desk).toContain("const said = flowProblemOf(error, 'design.failed')")
    expect(desk).toContain('return { words: office(said.key), reread: said.reread === true }')
  })
})
