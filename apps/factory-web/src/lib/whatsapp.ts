/**
 * The address that opens WhatsApp with a number and a text ready: the person still presses Send there. The app sends nothing and does not
 * know whether they did. Without a number WhatsApp asks whom to send it to.
 */
export const waLink = (phone: string | null | undefined, text: string): string => `https://wa.me/${String(phone ?? '').replace(/[^0-9]/g, '')}${text ? `?text=${encodeURIComponent(text)}` : ''}`
