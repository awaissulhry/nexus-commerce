import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import { CATALOGUE, createTranslator } from '../../../lib/i18n/messages'
import { createTemplate } from './api'
import { NEW_LABEL, newLabelInputOf, newLabelProblemOf } from './model'

/**
 * owr-s4-37 (S5's look16: New label › "Shared by several styles" was refused for a name the window never asks — the design lb-new draws
 * no name field) — Create names a shared label started from the defaults after its code, as the server needs (templates.ts: "Give the label
 * a name"); a style's label and one started from another keep the server's own name. A refused name is said in words.
 */
const en = createTranslator('en', CATALOGUE.en.labels ?? {})
const it_ = createTranslator('it', CATALOGUE.it.labels ?? {})
const sharedEn = (code: string) => en('new.sharedName', { code })

describe('owr-s4-37 — a new shared label is made with a name', () => {
  it('a shared label from the defaults: its code and "Shared label <code>" (en, it); the size and languages as typed', () => {
    expect(newLabelInputOf({ ...NEW_LABEL, kind: 'shared', code: ' lbl-demo-std ' }, sharedEn)).toEqual({ code: 'LBL-DEMO-STD', styleId: null, name: 'Shared label LBL-DEMO-STD', languages: ['it', 'en'], widthMm: '50', heightMm: '80' })
    expect(newLabelInputOf({ ...NEW_LABEL, kind: 'shared', code: 'LBL-DEMO-STD' }, (code) => it_('new.sharedName', { code })).name).toBe('Etichetta condivisa LBL-DEMO-STD')
  })

  it('no name sent where the server names it: a style\'s label (after its style), one started from another label (its name)', () => {
    const style = { id: 'style-1', code: 'DEMO-JKT-01', name: 'Giacca Touring Demo' }
    expect(newLabelInputOf({ ...NEW_LABEL, style }, sharedEn)).toEqual({ styleId: 'style-1', languages: ['it', 'en'], widthMm: '50', heightMm: '80' })
    expect(newLabelInputOf({ ...NEW_LABEL, kind: 'shared', code: 'LBL-COPY', fromTemplateId: 'tpl-1' }, sharedEn)).toEqual({ code: 'LBL-COPY', styleId: null, fromTemplateId: 'tpl-1', languages: ['it', 'en'], widthMm: '50', heightMm: '80' })
  })

  it('makes one: Create posts the shared label WITH its name (what the server asks before it makes it)', async () => {
    const sent: { path: string; body: Record<string, unknown> }[] = []
    const detail = { template: { id: 'tpl-new' } }
    const api = { post: (path: string, options: { body: Record<string, unknown>; schema: { parse: (value: unknown) => unknown } }) => (sent.push({ path, body: options.body }), Promise.resolve(detail)) }
    await createTemplate(api as never, newLabelInputOf({ ...NEW_LABEL, kind: 'shared', code: 'LBL-DEMO-STD' }, sharedEn)).catch(() => undefined)
    expect(sent).toEqual([{ path: '/compliance/labels', body: { code: 'LBL-DEMO-STD', styleId: null, name: 'Shared label LBL-DEMO-STD', languages: ['it', 'en'], widthMm: '50', heightMm: '80' } }])
  })

  it('a refusal in words: a name the label still needs, a code taken, anything else; the page uses this ONE rule', () => {
    expect(newLabelProblemOf(new ApiError('invalid', 400, 'validation_failed', 'x', null, [{ path: 'body/name', message: 'Give the label a name.' }]))).toBe('problem.name')
    expect(en('problem.name')).toBe('The label needs a name.')
    expect(newLabelProblemOf(new ApiError('invalid', 400, 'validation_failed', 'x', null, [{ path: 'body/code', message: 'x' }]))).toBe('new.problem.invalid')
    expect(newLabelProblemOf(new ApiError('conflict', 409, 'conflict', 'x'))).toBe('new.problem.taken')
    expect(newLabelProblemOf(new ApiError('forbidden', 403, 'forbidden', 'x'))).toBe('new.problem.forbidden')
    expect(newLabelProblemOf(new Error('x'))).toBe('new.problem.failed')
    const page = readFileSync(new URL('./LabelsPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain("const template = await createTemplate(api, newLabelInputOf(draft, (code) => t('new.sharedName', { code })))")
    expect(page).toContain('const key = newLabelProblemOf(error)')
    // The window says it before Create (the shared code's hint); no name field (the design lb-new draws none).
    expect(en('new.codeSharedHint')).toContain('Shared label')
    expect(it_('new.codeSharedHint')).toContain('Etichetta condivisa')
    expect(readFileSync(new URL('./view/NewLabelDialog.tsx', import.meta.url), 'utf8')).not.toMatch(/new\.name\b/)
  })
})
