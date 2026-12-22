import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { timeZoneChoices } from './model'
import { TimeZoneSelect } from './view/TimeZoneSelect'

/** The time zone of a company or a site: its country's zones first, and no country is left without its clock. */
const draw = (locale: 'en' | 'it', props: { value: string; country?: string }) =>
  renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'admin']) }, createElement(TimeZoneSelect, { ...props, onChange: () => {} })))

describe('the list of time zones', () => {
  it('has Karachi for a company of Pakistan, first', () => {
    expect(timeZoneChoices('Asia/Karachi', 'PK').near).toEqual(['Asia/Karachi'])
    // A company made before with the clock of Rome: what it has now, then its own.
    expect(timeZoneChoices('Europe/Rome', 'PK').near).toEqual(['Europe/Rome', 'Asia/Karachi'])
    expect(timeZoneChoices('', null).near).toEqual(['Europe/Rome', 'Asia/Karachi'])
  })
  it('keeps every other zone below, each once', () => {
    const { near, others } = timeZoneChoices('Europe/Rome', 'IT')
    expect(near).toEqual(['Europe/Rome'])
    expect(others).toContain('Asia/Karachi')
    expect(others).toContain('America/New_York')
    expect(others.filter((zone) => near.includes(zone))).toEqual([])
    expect(new Set(others).size).toBe(others.length)
  })
  it('is drawn in two groups, the country by its name', () => {
    expect(draw('en', { value: 'Asia/Karachi', country: 'PK' })).toContain('<optgroup label="Pakistan"><option value="Asia/Karachi" selected="">Asia/Karachi</option></optgroup>')
    expect(draw('it', { value: 'Europe/Rome', country: 'IT' })).toContain('<optgroup label="Italia"><option value="Europe/Rome" selected="">')
    expect(draw('it', { value: 'Europe/Rome', country: 'IT' })).toContain('Tutti gli altri fusi orari')
  })
})
