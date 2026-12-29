/** What the company's own data still lacks for its papers: by the paths of the refusal (factory-domain documents/legal), each with the field of the company's page. */
const COMPANY_NEEDS = { legalName: 'legalName', address: 'address', vatNumber: 'vatNumber', fiscalCode: 'fiscalCode', rea: 'reaNumber', shareCapital: 'shareCapital', currency: 'currency' } as const
export type CompanyNeed = keyof typeof COMPANY_NEEDS
/** The company's data a refused paper waits for. */
export const companyNeeds = (paths: readonly string[]): CompanyNeed[] => (Object.keys(COMPANY_NEEDS) as CompanyNeed[]).filter((need) => paths.includes(`company/${need}`))
/** Where they are typed, at the first one. */
export const companyNeedHref = (prefix: string, companyId: string, needs: readonly CompanyNeed[]): string => `${prefix}/admin/companies/${encodeURIComponent(companyId)}?tab=legal&field=${COMPANY_NEEDS[needs[0]!]}`
