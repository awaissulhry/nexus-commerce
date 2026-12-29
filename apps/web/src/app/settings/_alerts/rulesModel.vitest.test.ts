import { describe, expect, it } from 'vitest'
import { bodyOf, changesOf, channelsOf, formOf, NEW_RULE, numberWords, ruleWords, sameRule, waysOf, waysWords, whyHeld, type AlertRule } from './rulesModel'

const rule: AlertRule = { id: 'r', name: 'eBay fails', description: null, metric: 'errorRate', operator: 'gt', threshold: 0.05, windowMinutes: 15, channel: 'EBAY', notificationChannels: ['log', 'email:a@b.example', 'slack:https://s.example/x'], enabled: true, lastEvaluatedAt: null, lastValue: null, lastFired: false }
describe('an alert rule', () => {
  it('reads as a sentence', () => {
    expect(ruleWords(rule)).toBe('Calls that fail: more than 5 %, over 15 minutes, only eBay')
    expect([waysWords(rule.notificationChannels), waysWords(['log'])]).toEqual(['mail to a@b.example, Slack', 'nobody gets a message: it only stands here'])
  })
  it('goes through the form and back without a change', () => {
    const { name, metric, operator, threshold, windowMinutes, channel, notificationChannels } = rule
    expect(bodyOf(formOf(rule))).toEqual({ name, metric, operator, threshold, windowMinutes, channel, notificationChannels })
    // A press without a change is seen, and sends nothing.
    expect([sameRule(rule, formOf(rule)), sameRule(rule, { ...formOf(rule), threshold: '6' }), sameRule(rule, { ...formOf(rule), ways: { ...formOf(rule).ways, mail: '' } })]).toEqual([true, false, false])
    expect(channelsOf(waysOf(['log', 'email:a@b.example', 'email:c@d.example']))).toEqual(['log', 'email:a@b.example', 'email:c@d.example'])
  })
  it('🔴 sends only what this person changed: what another person changed in the same rule meanwhile stays', () => {
    const form = formOf(rule)
    expect(changesOf(rule, form)).toEqual({})
    expect(changesOf(rule, { ...form, threshold: '6' })).toEqual({ threshold: 0.06 })
    expect(changesOf(rule, { ...form, channel: '', ways: { ...form.ways, mail: 'c@d.example' } })).toEqual({ channel: null, notificationChannels: ['log', 'email:c@d.example', 'slack:https://s.example/x'] })
  })
  it('a daily health check reads as words, never as a name of the code', () => {
    const health = { ...rule, metric: 'platformHealth:orderSync', threshold: 1, channel: null }
    expect(ruleWords(health)).toBe('Health check “Order sync” is not right. Nexus looks once a day')
    expect([numberWords(health.metric, 0), numberWords(health.metric, 1), numberWords(health.metric, 2)]).toEqual(['right', 'needs a look', 'wrong'])
  })
  it('says why it cannot be saved', () => {
    expect([whyHeld(NEW_RULE), whyHeld({ ...NEW_RULE, name: 'x', ways: { mail: 'a@', slack: '', webhook: '' } }), whyHeld({ ...NEW_RULE, name: 'x', ways: { mail: '', slack: '', webhook: 'http://x' } }), whyHeld({ ...NEW_RULE, name: 'x' })]).toEqual(['Give the rule a name', 'One mail address is not complete', 'An address starts with https://', null])
    const slack = (address: string) => whyHeld({ ...NEW_RULE, name: 'x', ways: { mail: '', slack: address, webhook: '' } })
    expect([slack('https://hooks.slack.com/services/T/B/x'), slack('#alerts'), slack('https://evil.example/x')]).toEqual([null, null, 'A Slack address starts with https://hooks.slack.com/'])
  })
  it('a number that reads two ways is asked, never guessed: "1.200" was saved as 1.2', () => {
    const held = (threshold: string) => whyHeld({ ...NEW_RULE, name: 'x', metric: 'queueDepth', threshold }), saved = (threshold: string, metric = 'queueDepth') => bodyOf({ ...NEW_RULE, metric, threshold }).threshold
    expect(held('1.200')).toBe('1.200 can be 1200 or 1,2. Type 1200 or 1,2.')
    expect([held('1200'), held('1.200,50'), held('2,5'), held('abc'), held('')]).toEqual([null, null, null, 'Type a number', 'Type a number'])
    expect([saved('1200'), saved('1.200,50'), saved('2,5', 'errorRate')]).toEqual([1200, 1200.5, 0.025])
  })
})
