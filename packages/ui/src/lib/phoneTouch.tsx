'use client'

/**
 * DS — phone touch sizes for a whole area (Outbound v2 round 2, lead ruling L3, R9: every tap target ≥ 44 px at 390).
 *
 * The parts have their own `touch` flag (Button, Input, Select, Tabs, Menu, GridPager, GridCardList), which a page sets
 * part by part — and the round-2 audit found pages that never did (28 px band buttons, 19 px tabs, 26 px search fields).
 * Instead, an area turns it on ONCE: `AreaFrame phoneTouch` marks its root with `nds-phone-touch` and puts `true` in
 * this context. Under the DS sheet breakpoint (≤ 760 px, `useNarrow`) every DS control inside then takes its 44 px
 * target (`styles/patterns.css`, "Phone touch"): buttons, fields, selects and list triggers, tabs and their arrows,
 * segments, chips, steppers, page buttons, Close; switches, ticks, crumbs and "+n more" get a 44 px hit area without
 * moving the line. Desktop is unchanged.
 *
 * A portal renders into `<body>`, outside the frame's root; context does cross it, so the DS overlays (Modal, Drawer,
 * Menu, Listbox, MultiSelect) read `usePhoneTouch()` and put the same class on their own root.
 */
import { createContext, useContext, type ReactNode } from 'react'

/** The class that switches the phone touch sizes on for a subtree (at ≤ 760 px only). */
export const PHONE_TOUCH_CLASS = 'nds-phone-touch'

const PhoneTouchContext = createContext(false)

export function PhoneTouchProvider({ value, children }: { value: boolean; children: ReactNode }) {
  return <PhoneTouchContext.Provider value={value}>{children}</PhoneTouchContext.Provider>
}

/** True inside an area that asked for phone touch sizes (`AreaFrame phoneTouch`). */
export function usePhoneTouch(): boolean {
  return useContext(PhoneTouchContext)
}

/** The class for an overlay's own root: `nds-phone-touch` inside such an area, else nothing. */
export function phoneTouchClass(on: boolean): string {
  return on ? PHONE_TOUCH_CLASS : ''
}
