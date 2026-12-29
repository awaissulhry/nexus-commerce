import { describe, expect, it } from 'vitest'
import { lightOnPaper } from './paper'

const page = (dark: boolean) => {
  const classes = new Set(dark ? ['dark'] : [])
  const root = { classList: { contains: (name: string) => classes.has(name), add: (name: string) => void classes.add(name), remove: (name: string) => void classes.delete(name) } }
  const target = new EventTarget() as unknown as Window
  return { root, target, dark: () => classes.has('dark'), say: (event: string) => target.dispatchEvent(new Event(event)) }
}

describe('a page on paper is light', () => {
  it('a dark screen is light while it prints, and dark again after', () => {
    const { root, target, dark, say } = page(true)
    lightOnPaper(target, root)
    say('beforeprint')
    expect(dark()).toBe(false)
    say('afterprint')
    expect(dark()).toBe(true)
  })

  it('a light screen stays light', () => {
    const { root, target, dark, say } = page(false)
    lightOnPaper(target, root)
    say('beforeprint')
    say('afterprint')
    expect(dark()).toBe(false)
  })

  it('beside another that does the same (the design system\'s frame) the screen is dark again after, in any order', () => {
    const { root, target, dark, say } = page(true)
    lightOnPaper(target, root)
    lightOnPaper(target, root)
    say('beforeprint')
    expect(dark()).toBe(false)
    say('afterprint')
    expect(dark()).toBe(true)
  })

  it('a page that is left while it prints leaves the screen as it was', () => {
    const { root, target, dark, say } = page(true)
    const stop = lightOnPaper(target, root)
    say('beforeprint')
    stop()
    expect(dark()).toBe(true)
    say('beforeprint')
    expect(dark()).toBe(true)
  })
})
