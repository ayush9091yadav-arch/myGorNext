/**
 * Price contract (owner decision): every partner-facing price is GST-inclusive, and its API
 * field name ends in `_incl_gst` (for example `partner_nlc_incl_gst`). A partner_nlc of 0
 * means "price on request" and must be shown that way, never as ₹0.
 */
export const PRICE_ON_REQUEST_NLC = 0;
export const CSRF_HEADER = 'x-portal-csrf';
export const SESSION_COOKIE = '__Host-sid';
/** Login-flow secret on the web (32 random bytes, HttpOnly, Max-Age 600); the app sends it as a header. */
export const LOGIN_COOKIE = '__Host-login';
export const LOGIN_FLOW_HEADER = 'x-login-flow';
/** Trusted-device token on the web (32 random bytes, Max-Age 90 days); the app sends it as a header. */
export const DEVICE_COOKIE = '__Host-tdid';
export const DEVICE_TOKEN_HEADER = 'x-device-token';
