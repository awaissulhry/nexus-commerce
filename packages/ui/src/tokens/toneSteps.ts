/**
 * owr-b-7 (D8, the Owner's yes on the factory's plan, 2026-11-29: "ADD only …; change nothing that exists") — the order-workflow
 * design's tone additions (prototype `css/v2.css` `.t-<tone>`), beside the ten column-group tones of groupTones.ts, which stay
 * exactly as they are:
 *  - the SOLID step of every tone, `--nds-grid-tone-<tone>-solid` (the design's `--t-solid`, colour-700; slate 600): a number
 *    dot, a card's edge, a department's head or button, with white words on it (AA 4.5:1 or more on every tone). The design keeps
 *    it the SAME in light and dark, so the dark block restates it with the same value;
 *  - tones the ten do not have, with every step (`-bg`, `-fg`, `-rule`, `-solid`), on groupTones.ts's recipe (colour-100 ground,
 *    colour-900 text, colour-300 rule; dark: colour-900 at 50 % (brown 55 %), colour-200 text, colour-700 rule): `indigo` (the
 *    design's designer colour), and the department tones `brown` and `lime` (the design's departments 7 · 8 · 9 — design,
 *    molding, assembly — are indigo · brown · lime; a department takes any tone of `TONE_NAMES`).
 * Literal colours, as groupTones.ts: a tone is the same hue in every theme, and every colour is restated in the dark block.
 * Kept out of GROUP_TONES on purpose: those names are the product sheet's (`SHEET_TONES`, @nexus/shared) and stay ten.
 */
import type { CssVar } from './css-vars'
import type { GroupToneName } from './groupTones'

interface ExtraTone { bg: string; fg: string; rule: string; darkBg: string; darkFg: string; darkRule: string }

/** The tones beyond the ten (the design's), on the ten's recipe. */
export const EXTRA_TONES = {
  indigo: { bg: '#e0e7ff', fg: '#312e81', rule: '#a5b4fc', darkBg: 'color-mix(in srgb, #312e81 50%, transparent)', darkFg: '#c7d2fe', darkRule: '#4338ca' },
  // The department tones of the design's round 36 (prototype css/v2.css .t-brown, .t-lime): brown's dark ground is 55 %.
  brown: { bg: '#f5e6d8', fg: '#5b3413', rule: '#d6a877', darkBg: 'color-mix(in srgb, #5b3413 55%, transparent)', darkFg: '#f3d9bf', darkRule: '#92400e' },
  lime: { bg: '#ecfccb', fg: '#365314', rule: '#bef264', darkBg: 'color-mix(in srgb, #365314 50%, transparent)', darkFg: '#d9f99d', darkRule: '#4d7c0f' },
} as const satisfies Record<string, ExtraTone>

export type ExtraToneName = keyof typeof EXTRA_TONES

/** Every tone a part may wear: the ten column-group tones and the design's extra ones. */
export type ToneName = GroupToneName | ExtraToneName

/** The solid step of every tone (the design's `--t-solid`), the same in light and dark. */
export const TONE_SOLIDS = {
  slate: '#475569',
  purple: '#7e22ce',
  emerald: '#047857',
  pink: '#be185d',
  orange: '#c2410c',
  blue: '#1d4ed8',
  yellow: '#a16207',
  red: '#b91c1c',
  violet: '#6d28d9',
  cyan: '#0e7490',
  indigo: '#4338ca',
  brown: '#92400e',
  lime: '#4d7c0f',
} as const satisfies Record<ToneName, string>

/** Every tone's name: the ten, then the extra ones. */
export const TONE_NAMES = Object.keys(TONE_SOLIDS) as ToneName[]

/** The three department tones the design adds beside the ten (its departments 7 · 8 · 9), names exactly as the database holds them. */
export const NEW_DEPARTMENT_TONES = ['indigo', 'brown', 'lime'] as const satisfies readonly ExtraToneName[]

const extras = Object.entries(EXTRA_TONES) as Array<[ExtraToneName, ExtraTone]>
const solids = Object.entries(TONE_SOLIDS) as Array<[ToneName, string]>

export const toneStepVars: ReadonlyArray<CssVar> = [
  ...extras.flatMap(([name, t], i) => [
    { ...(i === 0 ? { section: 'Tier 3: the design\'s extra tones (tokens/toneSteps.ts — owr-b-7, D8)' } : {}), name: `--nds-grid-tone-${name}-bg`, value: t.bg },
    { name: `--nds-grid-tone-${name}-fg`, value: t.fg },
    { name: `--nds-grid-tone-${name}-rule`, value: t.rule },
  ]),
  ...solids.map(([name, value], i) => ({
    ...(i === 0 ? { section: 'Tier 3: every tone\'s solid step, the same in light and dark (tokens/toneSteps.ts — owr-b-7, D8)' } : {}),
    name: `--nds-grid-tone-${name}-solid`,
    value,
  })),
]

export const toneStepVarsDark: ReadonlyArray<CssVar> = [
  ...extras.flatMap(([name, t], i) => [
    { ...(i === 0 ? { section: 'Dark: the design\'s extra tones (tokens/toneSteps.ts)' } : {}), name: `--nds-grid-tone-${name}-bg`, value: t.darkBg },
    { name: `--nds-grid-tone-${name}-fg`, value: t.darkFg },
    { name: `--nds-grid-tone-${name}-rule`, value: t.darkRule },
  ]),
  ...solids.map(([name, value], i) => ({
    ...(i === 0 ? { section: 'Dark: every tone\'s solid step, restated with the same value (tokens/toneSteps.ts)' } : {}),
    name: `--nds-grid-tone-${name}-solid`,
    value,
  })),
]
