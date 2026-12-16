import { SUPPLY_LEVELS, SUPPLY_LEVEL_WORDS, type SupplyLevel, type SupplyStatus } from '@nexus/shared/supply-status'
import { createElement as h, type ReactNode } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { SupplyCard } from './SupplyCard'
import { SupplyCell, type SupplyLinkComponent } from './SupplyCell'
import { SUPPLY_LABELS as W } from './SupplyLabels'
import { SupplyLadderBar } from './SupplyLadderBar'
import { SupplyLevelPill } from './SupplyLevelPill'
import {
  SUPPLY_BAR_TONE,
  SUPPLY_LEVEL_TONE,
  countSupplyLevels,
  coverDaysText,
  supplyAdsWords,
  supplyCardLanes,
  supplyCountPct,
  supplyCoverText,
  supplyDots,
  supplyLevelWord, supplyDotsName,
} from './supplyModel'
import { SUPPLY_SAMPLES as S, SUPPLY_SAMPLE_BY_LEVEL } from './supplySamples'

const Link: SupplyLinkComponent = ({ href, children, ...rest }) => h('a', { href, ...rest }, children as ReactNode)
const tags = (html: string, tag: string) => html.match(new RegExp(`<${tag}[ >]`, 'g'))?.length ?? 0
const hrefs = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((m) => m[1]!.replace(/&amp;/g, '&'))

describe('the ladder: words and tones', () => {
  it('one word per level, the shared ladder', () => {
    expect(W.levels).toEqual(SUPPLY_LEVEL_WORDS)
    for (const level of SUPPLY_LEVELS) {
      const html = render(h(SupplyLevelPill, { level }))
      expect(html).toContain(`>${SUPPLY_LEVEL_WORDS[level]}</span>`)
      expect(html).toContain(`nds-pill ${SUPPLY_LEVEL_TONE[level]} has-dot`)
    }
  })

  it('Out and Critical are both red but differ by more than colour: Out is solid', () => {
    const out = render(h(SupplyLevelPill, { level: 'OUT' }))
    const crit = render(h(SupplyLevelPill, { level: 'CRITICAL' }))
    expect(SUPPLY_LEVEL_TONE.OUT).toBe('danger')
    expect(SUPPLY_LEVEL_TONE.CRITICAL).toBe('danger')
    expect(out).toContain('is-solid')
    expect(crit).not.toContain('is-solid')
    expect(out).toContain('>Out<')
    expect(crit).toContain('>Critical<')
  })

  it('tones: Low amber, OK green, Over blue; the bar uses the same roles', () => {
    expect(SUPPLY_LEVEL_TONE).toEqual({ OUT: 'danger', CRITICAL: 'danger', LOW: 'warning', OK: 'success', OVER: 'info' })
    expect(SUPPLY_BAR_TONE).toEqual({ OUT: 'bad', CRITICAL: 'bad', LOW: 'warn', OK: 'good', OVER: 'seq-3' })
  })
})

describe('model', () => {
  it('dots: always five, PO → Inbound → Own stock → FBA send → At Amazon, with words', () => {
    const dots = supplyDots(S.outBoth)
    expect(dots.map((d) => d.stage)).toEqual(['po', 'inbound', 'own', 'send', 'amazon'])
    expect(supplyDotsName(dots, W)).toBe('Pipeline: PO has units, Inbound has units, Own stock out, FBA send nothing, At Amazon critical')
    expect(supplyDotsName(supplyDots(S.outOwnLate), W)).toBe('Pipeline: PO nothing, Inbound late, Own stock out, FBA send nothing, At Amazon nothing')
    expect(supplyDotsName(supplyDots(S.outFba), W)).toBe('Pipeline: PO nothing, Inbound nothing, Own stock ok, FBA send has units, At Amazon out')
  })

  it('cover words as the board draws them', () => {
    expect(supplyCoverText(S.outBoth, W)).toBe('own 0 · FBA 4 d')
    expect(supplyCoverText(S.outOwnLate, W)).toBe('own 0')
    expect(supplyCoverText(S.outFba, W)).toBe('FBA 0 · own 20 d')
    expect(supplyCoverText(S.criticalOwn, W)).toBe('own 4 d')
    expect(supplyCoverText(S.lowFba, W)).toBe('FBA 7 d · own 30 d')
    expect(supplyCoverText(S.okBoth, W)).toBe('own 38 d · FBA 44 d')
    expect(supplyCoverText(S.okOwn, W, { fbaUnread: true })).toBe('own 41 d · FBA ?')
    expect(supplyCoverText(S.lowNoSales, W)).toBe('3 u · no sales')
    expect(coverDaysText(0.4)).toBe('<1 d')
    expect(coverDaysText(null)).toBeNull()
  })

  it('card lanes: own and Amazon nodes from the pipeline, links to the page that holds the step', () => {
    const [own, fba] = supplyCardLanes(S.outBoth, W)
    expect(own!.nodes.map((n) => n.label)).toEqual(['Suggestion', 'PO-2662', 'PO-2662', 'In stock'])
    expect(own!.cover).toBe('0 sellable')
    expect(own!.nodes[2]).toMatchObject({ state: 'now', href: '/fulfillment/inbound?shipment=ib-2662a', linkWords: 'Open in Inbound' })
    expect(own!.nodes[3]!.state).toBe('bad')
    expect(fba!.nodes.map((n) => n.label)).toEqual(['Proposal', 'Plan', 'Shipped', 'At Amazon'])
    expect(fba!.nodes[0]).toMatchObject({ state: 'late', detail: 'capped: own stock', href: '/fulfillment/outbound/fba?sku=GALE-JKT-BLK-M' })
    expect(fba!.cover).toBe('4 d · 11 u')
    const [, none] = supplyCardLanes(S.okOwn, W)
    expect(none).toMatchObject({ level: null, cover: 'not sold on FBA' })
    // Sold on FBA: the lane always has its level, also with nothing at Amazon.
    for (const s of [S.outFba, S.okBoth]) expect(supplyCardLanes(s, W)[1]!.level).toBe(s.where.fba!.level)
    const [, unread] = supplyCardLanes(S.okOwn, W, { fbaMissing: 'not-read' })
    expect(unread).toMatchObject({ level: null, cover: 'Amazon stock not read', coverTone: 'warning' })
    // The read gave this one SKU no number: its own reason, never "not sold on FBA".
    const reason = 'Amazon number not read: two seller SKUs'
    const blind = { ...S.okOwn, where: { ...S.okOwn.where, fbaNotRead: reason }, pipeline: { ...S.okOwn.pipeline, fba: { ...S.okOwn.pipeline.fba, inPlans: 12 } } }
    expect(supplyCardLanes(blind, W)[1]!.nodes.map((n) => n.detail)).toEqual(['—', W.inPlan(12), '—', 'not known'])
    expect(supplyCardLanes(blind, W)[1]).toMatchObject({ level: null, cover: reason, coverTone: 'warning' })
    expect(supplyCoverText(blind, W)).toBe('own 41 d · FBA not known')
    expect(supplyDotsName(supplyDots(blind), W)).toContain('At Amazon not known')
    expect([supplyLevelWord(blind, W), supplyLevelWord(S.okOwn, W)]).toEqual(['Own · OK', 'OK'])
    expect(render(h(SupplyCell, { status: blind, compact: true, linkAs: Link }))).toContain('Own · OK')
  })

  it('ads words are read only and hidden when not read', () => {
    expect(supplyAdsWords(S.outBoth, W)).toBe('Ads · bids one step down since 12 Dec (stock low). They go back by themselves when the status is OK. Read only here.')
    expect(supplyAdsWords(S.lowFba, W)).toBe('Ads · normal bids')
    expect(supplyAdsWords(S.criticalOwn, W)).toBeNull()
  })

  it('counts and shares', () => {
    const counts = countSupplyLevels(['OUT', 'OUT', 'LOW', 'OK', null, 'OVER'])
    expect(counts).toEqual({ OUT: 2, CRITICAL: 0, LOW: 1, OK: 1, OVER: 1 })
    expect(supplyCountPct(counts, 'OUT')).toBe(40)
    expect(supplyCountPct({}, 'OUT')).toBe(0)
  })
})

describe('SupplyCell (S)', () => {
  it('words per level, a where tag, cover, and the page that acts', () => {
    for (const level of SUPPLY_LEVELS) {
      const html = render(h(SupplyCell, { status: SUPPLY_SAMPLE_BY_LEVEL[level], linkAs: Link }))
      expect(html).toContain(`data-level="${level}"`)
      expect(html).toContain(`>${SUPPLY_LEVEL_WORDS[level]}</span>`)
      expect(html).toContain('class="nds-supply-where"')
    }
  })

  it('ONE Tab stop: the next step is the only link, to the owning page', () => {
    const html = render(h(SupplyCell, { status: S.outBoth, linkAs: Link }))
    expect(tags(html, 'a')).toBe(1)
    expect(tags(html, 'button')).toBe(0)
    expect(hrefs(html)).toEqual(['/fulfillment/inbound?shipment=ib-2662a'])
    expect(html).toContain('title="Acts in Inbound"')
    expect(html).toContain('aria-label="PO-2662 lands 18 Dec · opens Inbound (Out, own 0 · FBA 4 d)"')
    expect(html).toContain('<span class="nds-supply-pg" aria-hidden="true">Inbound</span>')
    expect(hrefs(render(h(SupplyCell, { status: S.criticalOwn, linkAs: Link })))).toEqual(['/fulfillment/replenishment?sku=GALE-JKT-BLK-S'])
    expect(hrefs(render(h(SupplyCell, { status: S.outFba, linkAs: Link })))).toEqual(['/fulfillment/outbound/fba?sku=AIRMESH-JKT-L'])
    expect(hrefs(render(h(SupplyCell, { status: S.overOwn, linkAs: Link })))).toEqual(['/fulfillment/stock?product=prod-MOSS-JKT-GRN-XXL'])
  })

  it('nothing to do: plain words, no Tab stop', () => {
    const html = render(h(SupplyCell, { status: S.okOwn, linkAs: Link }))
    expect(tags(html, 'a')).toBe(0)
    expect(html).toContain('<span class="nds-supply-next is-text">Nothing to do</span>')
  })

  it('a late step is an amber link; the dots are one image with words', () => {
    const html = render(h(SupplyCell, { status: S.outOwnLate, linkAs: Link }))
    expect(html).toContain('class="nds-supply-next is-late"')
    expect(html).toContain('PO-2655 5 d late')
    expect(html).toContain('role="img" aria-label="Pipeline: PO nothing, Inbound late, Own stock out, FBA send nothing, At Amazon nothing"')
    expect(html).toContain('title="Inbound: late"')
  })

  it('compact: no where tag, no page name; host words for cover and next', () => {
    const html = render(h(SupplyCell, { status: S.outBoth, compact: true, cover: 'worst M', nextWords: 'M: PO-2662 · 18 Dec', linkAs: Link }))
    expect(html).toContain('nds-supply-s is-compact')
    expect(html).not.toContain('nds-supply-where')
    expect(html).not.toContain('nds-supply-pg')
    expect(html).toContain('worst M')
    expect(html).toContain('>M: PO-2662 · 18 Dec</a>')
  })

  it('special cases: a note, a neutral word, loading', () => {
    const note = render(h(SupplyCell, { status: S.okOwn, fbaUnread: true, note: { words: 'Amazon read 7 h old', tone: 'warning' }, linkAs: Link }))
    expect(note).toContain('own 41 d · FBA ?')
    expect(note).toContain('data-tone="warning">Amazon read 7 h old')
    const neutral = render(h(SupplyCell, { neutral: { word: 'New', cover: 'no sales yet', note: 'judged after 14 d of sales' } }))
    expect(neutral).toContain('nds-pill neutral has-dot')
    expect(neutral).toContain('>New</span>')
    const loading = render(h(SupplyCell, { loading: true }))
    expect(loading).toContain('aria-busy="true"')
    expect(loading).toContain('Reading the supply status…')
  })
})

describe('SupplyCard (M)', () => {
  const card = (props: Parameters<typeof SupplyCard>[0]) => render(h(SupplyCard, { linkAs: Link, ...props }))

  it('both lanes, one next step, ONE button; Tab order = story, node links, then the button', () => {
    const html = card({ status: S.outBoth, storyHref: '?tab=story', lanes: { OWN: { name: 'Own · IT-MAIN' }, FBA: { name: 'Amazon · IT + DE' } } })
    expect(html).toContain('aria-label="Supply status"')
    expect(html).toContain('<h3 class="nds-supply-m-t">Supply status</h3>')
    expect(html).toContain('Own · IT-MAIN')
    expect(html).toContain('<ol class="nds-supply-nodes" aria-label="Amazon · IT + DE">')
    expect(hrefs(html)).toEqual([
      '?tab=story',
      '/fulfillment/replenishment?sku=GALE-JKT-BLK-M',
      '/fulfillment/inbound?shipment=ib-2662a',
      '/fulfillment/outbound/fba?sku=GALE-JKT-BLK-M',
      '/fulfillment/inbound?shipment=ib-2662a',
    ])
    expect(tags(html, 'button')).toBe(0)
    expect(html.match(/class="nds-btn sm"/g)).toHaveLength(1)
    expect(html).toContain('Open in Inbound</a></div>')
    expect(html).toContain('<b>Wait · PO-2662 lands 18 Dec.</b>')
    expect(html).toContain('Ads · bids one step down since 12 Dec')
  })

  it('FB-3e: one muted line under the Amazon lane names the other pools; none without them; S stays as it is', () => {
    const withPools = (otherPools: Array<{ code: string; market: string | null; units: number }>) => ({
      ...S.outFba, where: { ...S.outFba.where, fba: { ...S.outFba.where.fba!, pool: { code: 'AMAZON-IT-FBA', market: 'IT' }, otherPools } },
    })
    const de = { code: 'AMAZON-DE-FBA', market: 'DE', units: 40 }
    const one = card({ status: withPools([de]) })
    expect(one).toContain('<p class="nds-supply-lane-others">+40 at Amazon DE</p>')
    expect(tags(one, 'p class="nds-supply-lane-others"')).toBe(1)
    const many = card({ status: withPools([de, { code: 'AMAZON-FR-FBA', market: 'FR', units: 12 }, { code: 'AMAZON-ES-FBA', market: 'ES', units: 5 }, { code: 'AMAZON-EU-FBA', market: null, units: 2 }]) })
    expect(many).toContain('+40 at Amazon DE · +12 at Amazon FR · +5 at Amazon ES · +1 more</p>')
    expect(card({ status: withPools([]) })).not.toContain('nds-supply-lane-others')
    expect(card({ status: S.outFba })).not.toContain('nds-supply-lane-others')
    expect(render(h(SupplyCell, { status: withPools([de]), linkAs: Link }))).not.toContain('Amazon DE')
  })

  it('D7: the Amazon line has no pill when the SKU is not sold on FBA; sold on FBA with no stock it keeps Out', () => {
    const amazon = (status: SupplyStatus) => card({ status }).split('class="nds-supply-lane"')[2]!.split('<ol')[0]!
    expect(amazon(S.okOwn)).not.toContain('nds-supply-lv')
    expect(amazon(S.okOwn)).toContain('not sold on FBA')
    expect(amazon(S.outFba)).toMatch(/nds-supply-lv[^>]*>(<[^>]*>)*Out</)
    expect(amazon(S.outFba)).toContain('0 sellable')
    expect(amazon(S.outFba)).not.toContain('not sold on FBA')
  })

  it('each node says its state in words to a screen reader', () => {
    const html = card({ status: S.outBoth })
    expect(html).toContain('<span class="nds-vh">, under way</span>')
    expect(html).toContain('<span class="nds-vh">, problem</span>')
    expect(html).toContain('<span class="nds-vh">, needs a look</span>')
  })

  it('a primary action with the host words; nothing to do has no button', () => {
    const lo = card({ status: S.lowFba, action: { label: 'Approve in Outbound', primary: true } })
    expect(lo).toContain('class="nds-btn primary sm"')
    expect(lo).toContain('Approve in Outbound')
    const ok = card({ status: S.okOwn })
    expect(ok).not.toContain('nds-btn')
    expect(ok).toContain('<b>Nothing to do.</b> Nexus watches it; an alert comes only if the level changes.')
    expect(ok).toContain('not sold on FBA')
  })

  it('words per level, and read only: no button, no field, no form', () => {
    for (const level of SUPPLY_LEVELS as readonly SupplyLevel[]) {
      const html = card({ status: SUPPLY_SAMPLE_BY_LEVEL[level] })
      expect(html).toContain(`data-level="${level}"`)
      expect(html).toContain(`>${SUPPLY_LEVEL_WORDS[level]}</span>`)
      expect(tags(html, 'button') + tags(html, 'input') + tags(html, 'form') + tags(html, 'select')).toBe(0)
    }
  })

  it('phone layout and loading', () => {
    expect(card({ status: S.outBoth, layout: 'phone' })).toContain('nds-supply-m is-phone')
    const loading = card({ loading: true })
    expect(loading).toContain('aria-busy="true"')
    expect(loading).toContain('role="status"')
  })
})

describe('SupplyLadderBar', () => {
  const counts = { OUT: 14, CRITICAL: 9, LOW: 21, OK: 130, OVER: 12 }

  it('five parts in ladder order with words and counts; Out and Critical apart by word', () => {
    const html = render(h(SupplyLadderBar, { counts, onSelect: () => {} }))
    expect(html).toContain('aria-label="Supply status"')
    expect([...html.matchAll(/class="nds-stagebar-label">([^<]+)</g)].map((m) => m[1])).toEqual(['Out', 'Critical', 'Low', 'OK', 'Over'])
    expect(html).toContain('aria-label="Out: 14 SKUs, 8 %"')
    expect(html).toContain('aria-label="Critical: 9 SKUs, 5 %"')
    expect(html.match(/aria-pressed="false"/g)).toHaveLength(5)
    expect(html.match(/tabindex="0"/g)).toHaveLength(1)
    expect(html).toContain('<b>186</b> SKUs')
    expect(html).toContain('14 out (8 %)')
    expect(html).toContain('23 critical or out')
  })

  it('a level with nothing is held with its reason; links when the host gives hrefs', () => {
    const held = render(h(SupplyLadderBar, { counts: { ...counts, OVER: 0 }, onSelect: () => {} }))
    expect(held).toContain('No SKUs here')
    const links = render(h(SupplyLadderBar, { counts, hrefs: { OUT: '?status=OUT' }, linkAs: Link as never }))
    expect(links).toContain('href="?status=OUT"')
  })
})
