/**
 * owr-s4-14c (look round 2 TP-1 b; prototype prod.js Compliance "Made by", techpack.js:119 the CE label "EN 17092 · class AA · Seed
 * Factory A · <name>") — the factory that makes the product, by the name the person's session carries: the product's own company, else
 * the company the page works in. ONE function for the Compliance tab's Label ("Made by", since owr-s4-11) and the Tech pack's CE label.
 * Never the customer's legal maker (the DoC keeps that one, under Compliance › More). Pure.
 */
export function factoryNameOf(
  session: { readonly companies: readonly { readonly id: string; readonly name: string }[]; readonly company?: { readonly name: string } | null },
  companyId: string | null | undefined,
): string | null {
  return session.companies.find((company) => company.id === companyId)?.name ?? session.company?.name ?? null
}
