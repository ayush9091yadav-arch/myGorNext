import { SetMetadata } from '@nestjs/common';
import type { SessionData } from '../auth/session.store.js';

/**
 * Owner 08-12-2026: brand logins. A brand's person (a Third Party Employee in Sales Connect,
 * approved by the Credit Head) signs in like a store user but has no store. Their session
 * carries the brand codes they may see (`SessionData.brands`), the placeholder store id
 * BRAND_VIEW_FIRM_ID and the role `viewer`.
 *
 * Allow-list, not deny-list: SessionGuard answers 403 to a brand session on every route whose
 * handler is not marked @BrandView(). Only the catalogue reads (brand store, product list and
 * search, product page, similar, photos, brand art, offers), `/me`, log out and the usage events
 * carry the mark, and each of them filters to the session's brands on the server.
 * test/brand-login.test.ts enumerates the router and pins the list.
 */
export const BRAND_VIEW_KEY = 'mygronext:brand-view';

/** The handler may serve a brand login (method level only: never a whole controller). */
export const BrandView = (): MethodDecorator => SetMetadata(BRAND_VIEW_KEY, true);

/** The session is a brand login. */
export const isBrandSession = (s: Pick<SessionData, 'brands'>): boolean => s.brands !== undefined;

/**
 * The brand codes a catalogue read must stay within: the session's brands for a brand login,
 * null (no limit) for a store.
 */
export const brandScopeOf = (s: Pick<SessionData, 'brands'>): readonly string[] | null =>
  s.brands ?? null;

/** True when `code` may be shown to this session (always for a store session). */
export const inScope = (scope: readonly string[] | null, code: string): boolean =>
  scope === null || scope.includes(code);
