/**
 * owr-s2-36 step 2 (look round 6 "No-subject"; prototype rec.js:80 `${officeNo(o)} · ${o.subject || 'New order'}`, the portal
 * `portalNo(o)`) — the ONE way an order is named in a band and in every window's subtitle, both doors: "<number> · <subject>", and with
 * no subject (none given, or only spaces) "<number> · New order". `name` is the door's own number ("SEED-SO-0002"; the portal "Your
 * order 14", never an office series); `newOrder` the door's word for "New order". Pure; imports nothing.
 */
export function orderTitleWith(name: string, subject: string | null | undefined, newOrder: string): string {
  const said = subject?.trim()
  return `${name} · ${said || newOrder}`
}
