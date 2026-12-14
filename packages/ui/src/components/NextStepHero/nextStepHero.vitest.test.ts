import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { NEXT_STEP_TONES, isNextStepTone, nextStepIcon, nextStepView } from './nextStepHeroModel'

const base = { hasTitle: true, hasDescription: true, hasDue: true, hasAction: true }

describe('NextStepHero model', () => {
  it('icon by tone unless the host picks one', () => {
    expect(nextStepIcon('danger')).toBe('alert')
    expect(nextStepIcon('warning')).toBe('alert')
    expect(nextStepIcon('success')).toBe('ok')
    expect(nextStepIcon('info')).toBe('go')
    expect(nextStepIcon('neutral')).toBe('go')
    expect(nextStepIcon('warning', 'pause')).toBe('pause')
  })

  it('an unknown tone reads neutral', () => {
    expect(isNextStepTone('danger')).toBe(true)
    expect(isNextStepTone('red')).toBe(false)
    expect(nextStepView({ ...base, tone: 'red' }).tone).toBe('neutral')
    expect(NEXT_STEP_TONES).toEqual(['neutral', 'info', 'success', 'warning', 'danger'])
  })

  it('ready: draws only what is given', () => {
    expect(nextStepView({ ...base, tone: 'danger' })).toEqual({ tone: 'danger', icon: 'alert', loading: false, showTitle: true, showDescription: true, showDue: true, action: 'button' })
    const bare = nextStepView({ tone: 'success', hasTitle: true, hasDescription: false, hasDue: false, hasAction: false })
    expect(bare).toMatchObject({ icon: 'ok', showDescription: false, showDue: false, action: null })
  })

  it('loading: neutral, no icon, a skeleton action, the due line kept (no jump)', () => {
    const v = nextStepView({ ...base, tone: 'danger', loading: true })
    expect(v).toEqual({ tone: 'neutral', icon: null, loading: true, showTitle: false, showDescription: false, showDue: true, action: 'skeleton' })
    expect(nextStepView({ ...base, hasDue: false, loading: true }).showDue).toBe(false)
  })

  it('the stylesheet draws no left accent bar and gives the phone action 44 px', () => {
    const css = readFileSync(join(__dirname, 'nextStepHero.css'), 'utf8')
    expect(css).not.toMatch(/border-left|border-inline-start/)
    expect(css).toMatch(/border: 1px solid var\(--nds-border-subtle\)/)
    expect(css).toMatch(/min-height: 44px/)
  })

  it('the part file is a client component', () => {
    expect(readFileSync(join(__dirname, 'NextStepHero.tsx'), 'utf8').startsWith("'use client'")).toBe(true)
  })
})
