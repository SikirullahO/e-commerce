import { DEFAULT_CURRENCY, toMinorUnits } from "../money";

/**
 * The platform's flat delivery fee per shop (SHIPPING_FLAT_FEE_PER_SHOP, in
 * naira), charged by shops without prices of their own, in minor units.
 * Unset means none; an invalid value stops the service from starting. Every
 * service reads it here, so they all agree.
 */
export const flatShippingFeeMinor = (raw: string | undefined = process.env.SHIPPING_FLAT_FEE_PER_SHOP): number => {
  if (raw === undefined || raw.trim() === "") return 0;
  try {
    return toMinorUnits(raw, DEFAULT_CURRENCY);
  } catch {
    throw new Error(`SHIPPING_FLAT_FEE_PER_SHOP must be an amount in ${DEFAULT_CURRENCY}, e.g. 1500 or 1500.50`);
  }
};

/**
 * Delivery within Nigeria. A shop sets its own delivery prices by how far a
 * parcel travels from its home state: within the same state, within the
 * same region (one of Nigeria's six geopolitical zones), or anywhere else in
 * Nigeria. A price left empty means the shop does not deliver there.
 */

export const REGIONS = {
  "North Central": ["Benue", "FCT", "Kogi", "Kwara", "Nasarawa", "Niger", "Plateau"],
  "North East": ["Adamawa", "Bauchi", "Borno", "Gombe", "Taraba", "Yobe"],
  "North West": ["Jigawa", "Kaduna", "Kano", "Katsina", "Kebbi", "Sokoto", "Zamfara"],
  "South East": ["Abia", "Anambra", "Ebonyi", "Enugu", "Imo"],
  "South South": ["Akwa Ibom", "Bayelsa", "Cross River", "Delta", "Edo", "Rivers"],
  "South West": ["Ekiti", "Lagos", "Ogun", "Ondo", "Osun", "Oyo"],
} as const;

export type Region = keyof typeof REGIONS;
export type NigerianState = (typeof REGIONS)[Region][number];

/** The 36 states and the FCT, in alphabetical order. */
export const NIGERIAN_STATES: readonly NigerianState[] = (Object.values(REGIONS).flat() as NigerianState[]).sort();

const regionOf = new Map<NigerianState, Region>(
  (Object.entries(REGIONS) as [Region, readonly NigerianState[]][]).flatMap(([region, states]) => states.map((s) => [s, region] as const)),
);

const key = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z ]/g, " ")
    .replace(/\bstate\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const ALIASES: Record<string, NigerianState> = {
  abuja: "FCT",
  "federal capital territory": "FCT",
  "abuja fct": "FCT",
  "fct abuja": "FCT",
  nassarawa: "Nasarawa",
  akwaibom: "Akwa Ibom",
  "cross rivers": "Cross River",
};
const BY_KEY = new Map<string, NigerianState>([...NIGERIAN_STATES.map((s) => [key(s), s] as const), ...Object.entries(ALIASES)]);

/**
 * The Nigerian state a typed state name means ("lagos state", "Abuja",
 * "Akwa-Ibom"), or null when it is not one. Addresses saved before states
 * were picked from a list are free text, so they are read this way.
 */
export const toNigerianState = (text: string | null | undefined): NigerianState | null =>
  text ? (BY_KEY.get(key(text)) ?? null) : null;

export type DeliveryZone = "same_state" | "same_region" | "elsewhere";

export const ZONE_LABELS: Record<DeliveryZone, string> = {
  same_state: "Same state",
  same_region: "Same region",
  elsewhere: "Rest of Nigeria",
};

/** How far a parcel travels from the shop's state to the buyer's. */
export const deliveryZone = (from: NigerianState, to: NigerianState): DeliveryZone =>
  from === to ? "same_state" : regionOf.get(from) === regionOf.get(to) ? "same_region" : "elsewhere";

/** A shop's delivery prices, in minor units; null means "we do not deliver there". */
export interface DeliveryRates {
  originState: NigerianState;
  sameStateMinor: number;
  sameRegionMinor: number | null;
  elsewhereMinor: number | null;
}

export type DeliveryQuote =
  | { delivers: true; zone: DeliveryZone; feeMinor: number }
  | { delivers: false; zone: DeliveryZone | null; reason: "outside_nigeria" | "unknown_state" | "zone_not_served" };

/**
 * The delivery fee for one shop's parcel to an address. Only addresses in
 * Nigeria with a recognisable state get a price; the shop's own rates
 * decide the rest.
 */
export const quoteDelivery = (rates: DeliveryRates, address: { country: string; state: string }): DeliveryQuote => {
  if (address.country.toUpperCase() !== "NG") return { delivers: false, zone: null, reason: "outside_nigeria" };
  const to = toNigerianState(address.state);
  if (!to) return { delivers: false, zone: null, reason: "unknown_state" };
  const zone = deliveryZone(rates.originState, to);
  const fee = zone === "same_state" ? rates.sameStateMinor : zone === "same_region" ? rates.sameRegionMinor : rates.elsewhereMinor;
  return fee === null ? { delivers: false, zone, reason: "zone_not_served" } : { delivers: true, zone, feeMinor: fee };
};
