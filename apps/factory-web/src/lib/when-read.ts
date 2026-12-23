/**
 * A window opened by its address (`?new=…`, `?enrol=…`) is asked for before the page has read the lists it starts from. Drawn then, its form
 * is made of nothing: the site stands in the box, and inside it is empty, so nobody can save it. So every such window goes through here: it
 * opens when `lists` are read (null: not read yet), and is made once, of the real first choice. An empty list is read: the window then says
 * what is missing.
 */
export const whenRead = <Asked>(asked: Asked | null | undefined, ...lists: readonly unknown[]): Asked | null => (asked != null && lists.every((list) => list !== null && list !== undefined) ? asked : null)
