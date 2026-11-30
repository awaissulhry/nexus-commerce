/**
 * owr-b-7 (D8, ADD only): a sub-sidebar count may take a design tone (`WorkspaceNavItem.badgeTone`). Without one the row's markup
 * is today's, byte for byte; with one only a class is added, and every tone has its rule in patterns.css on the tone's own
 * ground and text tokens (`--nds-grid-tone-<tone>-bg|fg`).
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { GROUP_TONES } from '../tokens/groupTones'
import { NAV_BADGE_TONES, type NavBadgeTone } from './navBadgeTone'
import { SecondaryNavRow, type WorkspaceNavItem } from './WorkspaceSubheader'

const noop = () => {}
const row = (item: WorkspaceNavItem) => renderToStaticMarkup(createElement(SecondaryNavRow, { item, listId: 'rows-1', open: false, onToggle: noop, onNavigate: noop }))
const css = readFileSync(fileURLToPath(new URL('../styles/patterns.css', import.meta.url)), 'utf8')

describe('a sub-sidebar count in a design tone (owr-b-7, D8)', () => {
  it('names the design\'s five count colours, each a DS group tone (its tokens exist in light and dark)', () => {
    expect([...NAV_BADGE_TONES]).toEqual(['blue', 'yellow', 'emerald', 'slate', 'red'])
    for (const tone of NAV_BADGE_TONES) expect(Object.keys(GROUP_TONES), tone).toContain(tone)
  })

  it('without a tone the row is today\'s: the neutral Tag, no extra class', () => {
    const html = row({ id: 'incoming', label: 'Incoming', href: '#incoming', badge: '3' })
    expect(html).toContain('<span class="nds-tag neutral">3</span>')
    expect(html).not.toContain('nds-nav-count')
  })

  it('with a tone only the tone\'s class is added to the same Tag', () => {
    for (const tone of NAV_BADGE_TONES) {
      const html = row({ id: 'incoming', label: 'Incoming', href: '#incoming', badge: '12', badgeTone: tone })
      expect(html, tone).toContain(`<span class="nds-tag neutral nds-nav-count-${tone}">12</span>`)
    }
  })

  it('a tone without a count draws nothing', () => {
    const html = row({ id: 'teams', label: 'Teams', href: '#teams', badgeTone: 'yellow' })
    expect(html).not.toContain('nds-tag')
  })

  it('every tone has its rule on the tone\'s ground and text tokens, and nothing else', () => {
    const rules = [...css.matchAll(/\.nds-secondary-nav-link > \.nds-tag\.nds-nav-count-([a-z]+) \{([^}]*)\}/g)]
    expect(rules.map((m) => m[1])).toEqual([...NAV_BADGE_TONES])
    for (const [, tone, body] of rules) {
      const t = tone as NavBadgeTone
      expect(body.trim(), t).toBe(`color: var(--nds-grid-tone-${t}-fg); background: var(--nds-grid-tone-${t}-bg);`)
    }
  })
})
