import axiosInstance from "../utils/axiosInstance";

/** Shapes returned by the order and auth services (amounts in major units). */

export type CartProblem = "unavailable" | "insufficient_stock" | null;

export interface CartItem {
  id: string;
  productId: string;
  title: string;
  slug: string;
  image: string | null;
  shopId: string;
  shopName: string;
  quantity: number;
  selectedOptions: { color: string | null; size: string | null };
  currency: string;
  unitPrice: number;
  lineTotal: number;
  stock: number;
  problem: CartProblem;
}

export interface Cart {
  items: CartItem[];
  itemCount: number;
  subtotals: { currency: string; amount: number }[];
  canCheckout: boolean;
}

export interface CartLineInput {
  productId: string;
  quantity: number;
  selectedOptions?: { color?: string | null; size?: string | null };
}

export interface Address {
  id: string;
  label: string;
  fullName: string;
  phoneNumber: string;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  country: string;
  postalCode: string | null;
  isDefault: boolean;
}

export type AddressInput = Omit<Address, "id" | "line2" | "postalCode"> & {
  line2?: string;
  postalCode?: string;
};

export type PaymentMethod = "online" | "cash_on_delivery";

export interface OrderItem {
  id: string;
  productId: string | null;
  title: string;
  slug: string;
  image: string | null;
  selectedOptions: { color: string | null; size: string | null };
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  /** Whether the product can still be opened (and reviewed). */
  productAvailable: boolean;
}

export type ShopOrderStatus =
  | "awaiting_payment"
  | "processing"
  | "packed"
  | "shipped"
  | "out_for_delivery"
  | "delivered"
  | "cancelled";

export interface ShopOrder {
  id: string;
  shopId: string;
  shopName: string;
  status: ShopOrderStatus;
  subtotal: number;
  shipping: number;
  discount: number;
  total: number;
  items: OrderItem[];
  /** Every status this shop's part of the order has had, oldest first (UTC). */
  statusHistory: { status: ShopOrderStatus; at: string }[];
}

export interface Order {
  id: string;
  orderNumber: string;
  status: "pending_payment" | "confirmed" | "paid" | "cancelled" | "expired";
  paymentMethod: PaymentMethod;
  currency: string;
  subtotal: number;
  shipping: number;
  discount: number;
  total: number;
  discountCode: string | null;
  shippingAddress: Omit<Address, "id" | "isDefault">;
  reservedUntil: string | null;
  paidAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  shopOrders: ShopOrder[];
}

export interface CheckoutProblem {
  code: string;
  productId?: string;
  message: string;
}

// ---------------------------------------------------------------- cart

export const fetchCart = async () =>
  (await axiosInstance.get<{ cart: Cart }>("/order/api/cart")).data.cart;

export const addCartItem = async (line: CartLineInput) =>
  (await axiosInstance.post<{ cart: Cart }>("/order/api/cart/items", line)).data.cart;

export const updateCartItem = async (itemId: string, quantity: number) =>
  (await axiosInstance.patch<{ cart: Cart }>(`/order/api/cart/items/${itemId}`, { quantity }))
    .data.cart;

export const removeCartItem = async (itemId: string) =>
  (await axiosInstance.delete<{ cart: Cart }>(`/order/api/cart/items/${itemId}`)).data.cart;

export const mergeGuestCart = async (items: CartLineInput[]) =>
  (await axiosInstance.post<{ cart: Cart }>("/order/api/cart/merge", { items })).data.cart;

// ----------------------------------------------------------- addresses

export const fetchAddresses = async () =>
  (await axiosInstance.get<{ addresses: Address[] }>("/api/addresses")).data.addresses;

export const createAddress = async (input: AddressInput) =>
  (await axiosInstance.post<{ address: Address }>("/api/addresses", input)).data.address;

export const updateAddress = async (addressId: string, input: AddressInput) =>
  (await axiosInstance.put<{ address: Address }>(`/api/addresses/${addressId}`, input)).data
    .address;

export const deleteAddress = async (addressId: string) => {
  await axiosInstance.delete(`/api/addresses/${addressId}`);
};

/** Ends the buyer session; the server clears its cookies. */
export const logout = async () => {
  await axiosInstance.post("/api/logout-user");
};

export const changePassword = async (input: { currentPassword: string; newPassword: string }) =>
  (await axiosInstance.post<{ message: string }>("/api/change-password-user", input)).data;

// ------------------------------------------------------ signed-in devices

export interface SignedInDevice {
  id: string;
  device: string;
  signedInAt: string;
  lastActiveAt: string;
  /** This browser. */
  current: boolean;
}

export const fetchSessions = async () =>
  (await axiosInstance.get<{ sessions: SignedInDevice[] }>("/api/sessions")).data.sessions;

export const signOutDevice = async (sessionId: string) => {
  await axiosInstance.delete(`/api/sessions/${encodeURIComponent(sessionId)}`);
};

export const signOutOtherDevices = async () =>
  (await axiosInstance.post<{ signedOut: number }>("/api/sessions/sign-out-others")).data.signedOut;

// -------------------------------------------------------------- orders

export interface CheckoutPreview {
  currency: string;
  subtotal: number;
  /** Null until an address is chosen: delivery depends on its state. */
  shipping: number | null;
  discount: number;
  total: number | null;
  discountCode: string | null;
}

export const previewCheckout = async (input: {
  paymentMethod: PaymentMethod;
  couponCode?: string;
  addressId?: string | null;
}) =>
  (await axiosInstance.post<{ preview: CheckoutPreview }>("/order/api/checkout/preview", input))
    .data.preview;

export const placeOrder = async (
  input: { addressId: string; paymentMethod: PaymentMethod; couponCode?: string; expectedTotal?: number },
  idempotencyKey: string,
) =>
  (
    await axiosInstance.post<{ order: Order; replayed: boolean }>("/order/api/checkout", input, {
      headers: { "Idempotency-Key": idempotencyKey },
    })
  ).data;

export const fetchOrders = async (page = 1) =>
  (await axiosInstance.get<{ orders: Order[] }>(`/order/api/orders?page=${page}`)).data.orders;

export const fetchOrder = async (orderId: string) =>
  (await axiosInstance.get<{ order: Order }>(`/order/api/orders/${orderId}`)).data.order;

export interface OrderCounts {
  total: number;
  inProgress: number;
  completed: number;
}

export const fetchOrderCounts = async () =>
  (await axiosInstance.get<{ counts: OrderCounts }>("/order/api/orders/counts")).data.counts;

export const cancelOrder = async (orderId: string) =>
  (await axiosInstance.post<{ order: Order }>(`/order/api/orders/${orderId}/cancel`)).data.order;

export const startPayment = async (orderId: string) =>
  (
    await axiosInstance.post<{ authorizationUrl: string; reference: string }>(
      `/order/api/orders/${orderId}/pay`,
    )
  ).data;

export const verifyPayment = async (reference: string) =>
  (
    await axiosInstance.get<{ outcome: string; order: Order | null }>(
      `/order/api/payments/verify/${encodeURIComponent(reference)}`,
    )
  ).data;

/** Reads the API error message (and checkout problems) from an axios error. */
export const apiErrorMessage = (error: unknown, fallback: string) => {
  const data = (error as { response?: { data?: { message?: string } } })?.response?.data;
  return data?.message || fallback;
};

export const checkoutProblems = (error: unknown): CheckoutProblem[] => {
  const details = (error as { response?: { data?: { details?: { problems?: unknown } } } })
    ?.response?.data?.details;
  return Array.isArray(details?.problems) ? (details.problems as CheckoutProblem[]) : [];
};
