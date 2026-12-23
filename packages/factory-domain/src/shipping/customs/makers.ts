/**
 * Who makes the customs papers of the boxes that leave a site: ONE setting for each site with two answers (ShippingSettings.customsPapersBy).
 *
 *   AGENT   our customs agent makes them (the start of every site): they get the delivery note, the packing list and our commercial invoice;
 *           nothing of theirs is asked here before a box leaves
 *   US      we make them here: the commercial invoice, the postal form (CN 22 / CN 23) and, from the EU, the export declaration
 */
export const CUSTOMS_PAPERS_BY = ['AGENT', 'US'] as const
export type CustomsPapersBy = (typeof CUSTOMS_PAPERS_BY)[number]
export const CUSTOMS_PAPERS_BY_START: CustomsPapersBy = 'AGENT'
