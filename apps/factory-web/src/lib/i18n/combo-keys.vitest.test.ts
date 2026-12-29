import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { comboStep } from './combo-keys'

describe('the keys of the search field', () => {
  it('the arrows walk through what was found and stop at its ends', () => {
    expect(comboStep('ArrowDown', -1, 3)).toEqual({ mark: 0 })
    expect(comboStep('ArrowDown', 0, 3)).toEqual({ mark: 1 })
    expect(comboStep('ArrowDown', 2, 3)).toEqual({ mark: 2 })
    expect(comboStep('ArrowUp', -1, 3)).toEqual({ mark: 2 })
    expect(comboStep('ArrowUp', 0, 3)).toEqual({ mark: 0 })
  })

  it('Enter takes the marked one, or the only one; with several and none marked it marks the first and takes nothing', () => {
    expect(comboStep('Enter', 1, 3)).toEqual({ take: 1 })
    expect(comboStep('Enter', -1, 1)).toEqual({ take: 0 })
    expect(comboStep('Enter', -1, 3)).toEqual({ mark: 0 })
  })

  it('nothing found, and every other key, stay with the field', () => {
    expect(comboStep('Enter', -1, 0)).toBeNull()
    for (const key of ['Tab', 'Escape', 'a', 'ArrowLeft']) expect(comboStep(key, 0, 3), key).toBeNull()
  })

  it('every search field of the program has them: the one wrapper of the design system\'s', () => {
    expect(readFileSync(new URL('./ds-parts.tsx', import.meta.url), 'utf8')).toContain('onKeyDown={comboKeys}')
  })
})
