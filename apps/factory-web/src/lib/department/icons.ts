import { Boxes, CircleDot, Cylinder, Droplet, Flag, Hand, Layers, Package, Pencil, PenTool, Pin, Puzzle, Ruler, Scissors, Shirt, ShieldCheck, type LucideIcon } from 'lucide-react'

/**
 * owb-b4 w4.2 — a department's icon id (lucide kebab name, fixed by the seed: owb-b1 a.6) → its lucide icon. A fixed map, so the bundle
 * holds these and not every lucide icon. An id the map does not know (a department made later with another icon) draws a plain dot,
 * never a crash: S4 adds an id here when the server gives one.
 * owr-s4-6b (6.5; owr-s4-5 step 4, C2): a department made in Manage takes its icon BY TURN of seven — layers, boxes, pin, scissors,
 * hand, ruler, flag (the design's "needle" has no lucide icon: pin, the nearest). The chip draws no icon (the design's stageChip); the
 * strip's tiles and the route builder's flags do.
 */
export const DEPARTMENT_ICONS: Readonly<Record<string, LucideIcon>> = Object.freeze({
  ruler: Ruler,
  scissors: Scissors,
  layers: Layers,
  shirt: Shirt,
  'shield-check': ShieldCheck,
  package: Package,
  // owr-b-32 (32.6; prototype js/prod.js:240 DEPTS): the design's icons of 7 Design and 8 Molding (9 Assembly's `boxes` is below); the seed
  // gives them since owr-b-32. The three ids before stay: a database seeded earlier keeps them until it is seeded again or changed.
  pencil: Pencil,
  droplet: Droplet,
  'pen-tool': PenTool,
  cylinder: Cylinder,
  puzzle: Puzzle,
  // owb-pd6 (S4 settle 7): the icon the server gave a new department before owr-s4-5; old rows may keep it.
  'circle-dot': CircleDot,
  // owr-s4-6b: the icons of the turn the server gives a new department (owr-s4-5 step 4) that the seed's nine do not use.
  boxes: Boxes,
  pin: Pin,
  hand: Hand,
  flag: Flag,
})

/** The icon of an id, or null (the part draws a plain dot). */
export const departmentIconOf = (id: string | null | undefined): LucideIcon | null => (id && Object.hasOwn(DEPARTMENT_ICONS, id) ? DEPARTMENT_ICONS[id]! : null)
