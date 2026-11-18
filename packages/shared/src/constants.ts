/**
 * Price contract (owner decision): every partner-facing price is GST-inclusive, and its API
 * field name ends in `_incl_gst` (for example `partner_nlc_incl_gst`). A partner_nlc of 0
 * means "price on request" and must be shown that way, never as ₹0.
 */
export const PRICE_ON_REQUEST_NLC = 0;
export const CSRF_HEADER = 'x-portal-csrf';
export const SESSION_COOKIE = '__Host-sid';
