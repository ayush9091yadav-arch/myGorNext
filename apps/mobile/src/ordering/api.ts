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
  orderErrorText,
  type Cart,
  type ChangeRequestBody,
  type OrderIssueCreate,
  type OrderReviewBody,
  type OrderSubmit,
} from '@mygronext/shared';
import { ApiError, apiGet, apiPatch, apiPost, request } from '../api/client';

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
  async add(productId: string, units: number): Promise<Cart> {
    return cartAfter(await apiPost('/cart/lines', { productId, units }, z.unknown()));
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

/** The words for a failed ordering call (shared with the web). */
export const errorText = (err: unknown): string =>
  err instanceof ApiError && err.code === 'network'
    ? 'No connection. Check your internet and try again.'
    : orderErrorText(errorCode(err) || undefined);
