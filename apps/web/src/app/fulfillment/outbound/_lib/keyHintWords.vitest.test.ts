import { describe, expect, it } from 'vitest'
import { keyHintWords } from './keyHintWords'

const h = (key: string, keyLabel: string, label: string) => ({ key, keyLabel, label, disabled: false })

describe('keyHintWords (R3)', () => {
  it('letters print lower case; Enter, Esc and / stay', () => {
    const out = keyHintWords([h('j', 'J', 'Next row'), h('Enter', 'Enter', 'Open'), h('Escape', 'Esc', 'Clear'), h('/', '/', 'Scan box')])
    expect(out.map((x) => x.keyLabel)).toEqual(['j', 'Enter', 'Esc', '/'])
  })

  it('the tab keys fold into one "1–n Tabs" where the first was', () => {
    const out = keyHintWords([h('j', 'J', 'Next row'), h('1', '1', 'To pick'), h('2', '2', 'Picked'), h('3', '3', 'Batches'), h('Escape', 'Esc', 'Clear')], ['1', '2', '3'])
    expect(out.map((x) => `${x.keyLabel} ${x.label}`)).toEqual(['j Next row', '1–3 Tabs', 'Esc Clear'])
  })
})
