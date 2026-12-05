import { AlertTriangle, ArrowLeftRight, Calendar, Check, FileText, Image, Info, Landmark, Package, Pause, Printer, Route, SlidersHorizontal, Trash2, Truck, Users, type LucideIcon } from 'lucide-react'
import type { WindowTone } from './model'

/**
 * owr-b-63 (FINISH row 5; P ui.js:282-285, round 36 QA V1-26 · V2-17: "ONE head for every window: an icon tile, then the title. The
 * icon follows the words of the title. The floor keeps its plain head") — the tile of a window that names no icon of its own: the
 * design's table `M_ICON`, in its order (the first rule whose words the title holds), else the design's `info` in slate. The design's
 * words are English; the office reads Italian too, so each rule also holds the Italian words of the same thing. Pure.
 */
const RULES: readonly (readonly [RegExp, LucideIcon, WindowTone])[] = [
  [/print|scan code|card|stamp|scheda|cartellin/i, Printer, 'violet'],
  [/team|squadr/i, Users, 'violet'],
  [/route|percors/i, Route, 'orange'],
  [/structure|rule|struttur|regol/i, SlidersHorizontal, 'violet'],
  [/ship|parcel|spedi|spediz|pacco|pacchi/i, Truck, 'emerald'],
  [/confirm|confer/i, Check, 'blue'],
  [/basket|cesto|cesti/i, Package, 'cyan'],
  [/design|mockup|picture|disegn|immagin|foto/i, Image, 'pink'],
  [/price|pay|money|cost|rate|prezz|pagament|tariff/i, Landmark, 'emerald'],
  // owr-s4-ns-take (lead 43, 2026-12-06): P's `take` meant "Take out" — now "take … out / off / down" (words between, never the
  // "off" of "write-off") and "take … request" (a request withdrawn). A "take … back" that undoes a recorded act deletes nothing:
  // no bin (cost-sheets, piece rates, subcontracting, quality, bank, write-off). "taken" counts; "intake" and "takes" never did mean it.
  [/delete|withdraw|cancel|\btaken?\b[^.?!:]*?(?<![\w-])(?:out|off|down)\b|\btake\b[^.?!:]*\brequest\b|elimin|ritir|annull/i, Trash2, 'red'],
  [/problem/i, AlertTriangle, 'red'],
  [/hold|blocc|sospes|sospend/i, Pause, 'yellow'],
  [/ask|answer|chang|review|chied|richiest|rispost|rispond|modific|cambi|revision/i, ArrowLeftRight, 'blue'],
  [/file|document|allegat/i, FileText, 'blue'],
  [/person|people|customer|unit|persone|client|reparto|unità/i, Users, 'blue'],
  [/date|promise|scadenz|promess/i, Calendar, 'emerald'],
]

/** The icon tile a window's title gives (the design's table), else `info` in slate. */
export function windowIconOf(title: string): { readonly icon: LucideIcon; readonly tone: WindowTone } {
  const hit = RULES.find(([words]) => words.test(title))
  return hit ? { icon: hit[1], tone: hit[2] } : { icon: Info, tone: 'slate' }
}
