import { describe, expect, it } from 'vitest'
import { asksItself, runsAs } from './rule-runs-as.js'

describe('how a rule really runs', () => {
  it('its own switch on "manual" makes Auto and Watch ask; Off stays Off, and a rule without the switch is what its level says', () => {
    const levels = ['OFF', 'OBSERVE', 'PROPOSE', 'AUTO'], with_ = (control?: string) => levels.map((l) => runsAs(l, [{ type: 'bid', ...(control ? { control } : {}) }]))
    expect(with_('manual')).toEqual(['OFF', 'PROPOSE', 'PROPOSE', 'PROPOSE']); expect(with_('automate')).toEqual(levels); expect(with_()).toEqual(levels)
  })
  it('only the first action holds the switch, and no actions is no switch', () => expect([asksItself([{ type: 'notify' }, { control: 'manual' }]), asksItself([]), asksItself(null), asksItself('x'), asksItself([null])]).toEqual([false, false, false, false, false]))
})
