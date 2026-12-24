import { describe, expect, it } from 'vitest'
import { bodyOf, channelsOf, formOf, NEW_RULE, ruleWords, waysOf, waysWords, whyHeld, type AlertRule } from './rulesModel'

const rule: AlertRule = { id: 'r', name: 'eBay fails', description: null, metric: 'errorRate', operator: 'gt', threshold: 0.05, windowMinutes: 15, channel: 'EBAY', notificationChannels: ['log', 'email:a@b.example', 'slack:https://s.example/x'], enabled: true, lastEvaluatedAt: null, lastValue: null, lastFired: false }
describe('an alert rule', () => {
  it('reads as a sentence', () => {
    expect(ruleWords(rule)).toBe('Calls that fail: more than 5 %, over 15 minutes, only eBay')
    expect([waysWords(rule.notificationChannels), waysWords(['log'])]).toEqual(['mail to a@b.example, Slack', 'nobody gets a message: it only stands here'])
  })
  it('goes through the form and back without a change', () => {
    const { name, metric, operator, threshold, windowMinutes, channel, notificationChannels } = rule
    expect(bodyOf(formOf(rule))).toEqual({ name, metric, operator, threshold, windowMinutes, channel, notificationChannels })
    expect(channelsOf(waysOf(['log', 'email:a@b.example', 'email:c@d.example']))).toEqual(['log', 'email:a@b.example', 'email:c@d.example'])
  })
  it('says why it cannot be saved', () => {
    expect([whyHeld(NEW_RULE), whyHeld({ ...NEW_RULE, name: 'x', ways: { mail: 'a@', slack: '', webhook: '' } }), whyHeld({ ...NEW_RULE, name: 'x', ways: { mail: '', slack: 'http://x', webhook: '' } }), whyHeld({ ...NEW_RULE, name: 'x' })]).toEqual(['Give the rule a name', 'One mail address is not complete', 'An address starts with https://', null])
  })
})
