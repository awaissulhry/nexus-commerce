import { describe, expect, it } from 'vitest'
import { keepLanguage, languagesKept } from './languages-kept'

const phone = () => {
  const kept = new Map<string, string>()
  return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) }
}
describe('the languages a phone of the floor holds', () => {
  it('those of the last two people who signed in, the last one first; the same language stands once', () => {
    const store = phone()
    expect(languagesKept(store)).toEqual([])
    keepLanguage(store, 'it')
    keepLanguage(store, 'ur')
    expect(languagesKept(store)).toEqual(['ur', 'it'])
    keepLanguage(store, 'it')
    expect(languagesKept(store)).toEqual(['it', 'ur'])
    keepLanguage(store, 'en')
    expect(languagesKept(store)).toEqual(['en', 'it'])
  })
  it('a phone that keeps nothing, or something else under this name, still opens', () => {
    const shut = { getItem: () => { throw new Error('shut') }, setItem: () => { throw new Error('shut') } }
    expect([languagesKept(shut), keepLanguage(shut, 'ur'), languagesKept(null)]).toEqual([[], ['ur'], []])
    expect(languagesKept({ getItem: () => 'xx,ur,,en,it', setItem: () => undefined })).toEqual(['ur', 'en'])
  })
})
