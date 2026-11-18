/**
 * Every API route must be listed here with the exact titles of the tests that
 * prove it (security design section 5). Add an entry with every new route.
 * Titles are matched against `it(...)`/`test(...)` calls in test/**\/*.test.ts.
 */
export type RouteTests =
  { public: true } | { public?: undefined; leakTest: string; roleTest: string };

export const ROUTE_TESTS: Record<string, RouteTests> = {
  'GET /v1/health': { public: true },
  'GET /v1/ready': { public: true },
  'POST /v1/auth/otp/request': { public: true },
  'POST /v1/auth/otp/verify': { public: true },
  'POST /v1/auth/complete': { public: true },
  'POST /v1/auth/logout': {
    leakTest: 'two-person leak: logout ends only the caller session',
    roleTest: 'role: every role can log out; no session is 401',
  },
  'GET /v1/home/credit': {
    leakTest: 'two-dealer leak: firm A session never sees firm B',
    roleTest: 'viewer can read credit, purchaser cannot read a ledger.view-only probe route',
  },
};
