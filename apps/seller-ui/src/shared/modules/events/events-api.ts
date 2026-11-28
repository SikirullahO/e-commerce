import axiosInstance from "apps/seller-ui/src/utils/axiosInstance";

export type EventStatus = "upcoming" | "running" | "ended";

export interface SellerEvent {
  productId: string;
  title: string;
  slug: string;
  image: string | null;
  currency: string;
  salePrice: number;
  regularPrice: number;
  offerPrice: number | null;
  startsAt: string;
  endsAt: string;
  stock: number;
  status: EventStatus;
}

export interface NewEvent {
  productId: string;
  /** Naira, as typed. */
  offerPrice: string;
  startsAt: string;
  endsAt: string;
}

export const EVENTS_QUERY_KEY = ["seller-events"];

export const fetchEvents = async () =>
  (await axiosInstance.get<{ events: SellerEvent[] }>("/product/api/seller/events")).data.events;

export const createEvent = async (event: NewEvent) =>
  (await axiosInstance.post("/product/api/seller/events", event)).data;

export const endEvent = async (productId: string) =>
  (await axiosInstance.post(`/product/api/seller/events/${productId}/end`)).data;

/**
 * A <input type="datetime-local"> value is read as Lagos time (UTC+1 all
 * year, no daylight saving) and sent as an exact instant.
 */
export const lagosLocalToIso = (value: string) => new Date(`${value}:00+01:00`).toISOString();

/** The current Lagos time as a datetime-local value, for the form's defaults. */
export const lagosLocalNow = (offsetMs = 0) =>
  new Date(Date.now() + offsetMs + 60 * 60 * 1000).toISOString().slice(0, 16);

export const formatLagos = (iso: string) =>
  new Intl.DateTimeFormat("en-NG", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Lagos",
  }).format(new Date(iso));

export const money = (amount: number, currency = "NGN") =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency }).format(amount);
