/**
 * owr-s2-36 step 2 (look round 6 "No-subject"; prototype rec.js:80 `${officeNo(o)} · ${o.subject || 'New order'}`, the portal
 * `portalNo(o)`) — the ONE way an order is named in a band and in every window's subtitle, both doors: "<number> · <subject>".
 * PR-22 (video helper, 12-21): with no subject (none given, or only spaces) the number ALONE — "Your order 1", "SEED-SO-0002" — never
 * "<number> · New order": a placeholder in the subject's place read as if it were the subject. `name` is the door's own number
 * ("SEED-SO-0002"; the portal "Your order 14", never an office series). Pure; imports nothing.
 */
export function orderTitleWith(name: string, subject: string | null | undefined): string {
  const said = subject?.trim()
  return said ? `${name} · ${said}` : name
}

/**
 * owr-s2-39b step 3 (look round 7 C-O10a phone; prototype rec.js ordersGrid qcard `<small>${o.subject || 'New order'} · promised …</small>`)
 * — the subject alone where the number stands apart (the phone qcard's small line): the same rule as `orderTitleWith`, "New order"
 * with no subject (none given, or only spaces). Pure; imports nothing.
 */
export function orderSubjectWith(subject: string | null | undefined, newOrder: string): string {
  return subject?.trim() || newOrder
}
