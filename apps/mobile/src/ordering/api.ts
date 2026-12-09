import { z } from 'zod';
import {
  BuyAgainResponse,
  type BuyAgain,
  CartResponse,
  OrderIssueCreatedResponse,
  OrderIssuesResponse,
  OrderResponse,
  OrderReviewResponse,
  OrdersResponse,
  PickupOptionsResponse,
  ShipToResponse,
  CANT_REACH_TEXT,
  orderErrorText,
  type Cart,
  type ChangeRequestBody,
  type OrderIssueCreate,
  type OrderReviewBody,
  type OrderSubmit,
} from '@mygronext/shared';
import { ApiError, apiGet, apiPatch, apiPost, request } from '../api/client';
import { newOpId } from './offline-cart';

/**
 * The ordering calls (plan 13; the shapes are the shared contract). A change to the cart answers
 * the cart when the API sends it, else the cart is read again, so the badge is never stale.
 */
const getCart = async (): Promise<Cart> => (await apiGet('/cart', CartResponse)).data;

async function cartAfter(answer: unknown): Promise<Cart> {
  const parsed = CartResponse.safeParse(answer);
  return parsed.success ? parsed.data.data : getCart();
}

export const orderingApi = {
  cart: getCart,
  /**
   * `opId` (deep review F4): the add's id; the API applies an add with an id it has seen once
   * only, so an add sent again after its answer was lost does not double the units.
   */
  async add(productId: string, units: number, opId: string = newOpId()): Promise<Cart> {
    return cartAfter(await apiPost('/cart/lines', { productId, units, opId }, z.unknown()));
  },
  async setUnits(lineId: string, units: number): Promise<Cart> {
    return cartAfter(
      await apiPatch(`/cart/lines/${encodeURIComponent(lineId)}`, { units }, z.unknown()),
    );
  },
  async remove(lineId: string): Promise<Cart> {
    return cartAfter(
      await request('DELETE', `/cart/lines/${encodeURIComponent(lineId)}`, z.unknown()),
    );
  },
  // Ruling 400: Saved for later. These need a connection (never kept to send later).
  async saveForLater(lineId: string): Promise<Cart> {
    return cartAfter(
      await apiPost(`/cart/lines/${encodeURIComponent(lineId)}/save`, {}, z.unknown()),
    );
  },
  async moveToCart(savedId: string): Promise<Cart> {
    return cartAfter(
      await apiPost(`/cart/saved/${encodeURIComponent(savedId)}/move`, {}, z.unknown()),
    );
  },
  async deleteSaved(savedId: string): Promise<Cart> {
    return cartAfter(
      await request('DELETE', `/cart/saved/${encodeURIComponent(savedId)}`, z.unknown()),
    );
  },
  /** Ruling 406: a whole order, one of its lines (`lineNo`) or the lines of an invoice. */
  async buyAgain(body: BuyAgain) {
    return (await apiPost('/cart/buy-again', body, BuyAgainResponse)).data;
  },
  shipTo: async () => (await apiGet('/orders/ship-to', ShipToResponse)).data.items,
  /** Ruling 402: the branches, days and times a pickup can be booked for. */
  pickupOptions: async () => (await apiGet('/orders/pickup-options', PickupOptionsResponse)).data,
  review: async (body: OrderReviewBody) =>
    (await apiPost('/orders/review', body, OrderReviewResponse)).data,
  submit: async (body: OrderSubmit) => (await apiPost('/orders', body, OrderResponse)).data,
  orders: async () => (await apiGet('/orders', OrdersResponse)).data.items,
  order: async (id: string) => await apiGet(`/orders/${encodeURIComponent(id)}`, OrderResponse),
  request: async (id: string, body: ChangeRequestBody) =>
    apiPost(`/orders/${encodeURIComponent(id)}/requests`, body, z.unknown()),
  /** Ruling 405: help with an order. */
  issues: async (id: string) =>
    (await apiGet(`/orders/${encodeURIComponent(id)}/issues`, OrderIssuesResponse)).data.items,
  myIssues: async () => (await apiGet('/order-issues', OrderIssuesResponse)).data.items,
  raiseIssue: async (id: string, body: OrderIssueCreate) =>
    (await apiPost(`/orders/${encodeURIComponent(id)}/issues`, body, OrderIssueCreatedResponse))
      .data,
};

/** The API's error code, or '' for a network or unknown error. */
export const errorCode = (err: unknown): string => (err instanceof ApiError ? err.code : '');

/**
 * Deep review F5: a call whose outcome is unknown. It may have reached the server and been done
 * (the answer was lost, the server failed after its work, or the answer could not be read).
 */
export const outcomeUnknown = (err: unknown): boolean =>
  err instanceof ApiError &&
  (err.code === 'network' || err.code === 'bad_response' || err.status >= 500);

/** F5: what a send whose answer never arrived says (never "Your cart is empty"). */
export const ORDER_MAYBE_SENT =
  'We could not confirm your order. Check Your orders: it may have gone through.';

/** The words for a failed ordering call (shared with the web). */
export const errorText = (err: unknown): string =>
  err instanceof ApiError && err.code === 'network'
    ? CANT_REACH_TEXT
    : err instanceof ApiError && err.code === 'bad_response'
      ? 'The answer could not be read. Check before you try again: it may have gone through.'
      : orderErrorText(errorCode(err) || undefined);
