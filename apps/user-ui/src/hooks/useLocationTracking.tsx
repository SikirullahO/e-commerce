"use client";

import { useEffect, useState } from "react";

const LOCATION_STORAGE_KEY = "user_location";
const LOCATION_EXPIRY_MS = 20 * 24 * 60 * 60 * 1000;
const LOCATION_LOOKUP_URL = "https://ipapi.co/json/";

type StoredLocation = { country: string; city: string; timestamp: number };

const getLocationFromStorage = (): StoredLocation | null => {
  try {
    const raw = localStorage.getItem(LOCATION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredLocation>;
    if (typeof parsed.timestamp !== "number") return null;
    if (Date.now() - parsed.timestamp > LOCATION_EXPIRY_MS) return null;
    return {
      country: String(parsed.country ?? ""),
      city: String(parsed.city ?? ""),
      timestamp: parsed.timestamp,
    };
  } catch {
    // Corrupt or inaccessible storage: treat as no cached location.
    return null;
  }
};

/**
 * One lookup per page load, shared by every component that asks (each product
 * card uses this hook, so separate lookups would hit the provider's rate
 * limit). A failed lookup is not retried until the next page load.
 */
let pendingLookup: Promise<StoredLocation | null> | null = null;

const lookUpLocation = (): Promise<StoredLocation | null> => {
  pendingLookup ??= fetch(LOCATION_LOOKUP_URL)
    .then((res) => {
      if (!res.ok) throw new Error(`Location lookup failed (${res.status})`);
      return res.json();
    })
    .then((data: { country_name?: string; city?: string }) => {
      const found: StoredLocation = {
        country: data.country_name ?? "",
        city: data.city ?? "",
        timestamp: Date.now(),
      };
      localStorage.setItem(LOCATION_STORAGE_KEY, JSON.stringify(found));
      return found;
    })
    .catch((err: unknown) => {
      console.warn("Failed to fetch location:", err);
      return null;
    });
  return pendingLookup;
};

/**
 * Approximate visitor location (country/city) used for analytics. Storage is
 * read after mount so server and client renders match.
 */
const useLocationTracking = () => {
  const [location, setLocation] = useState<StoredLocation | null>(null);

  useEffect(() => {
    const cached = getLocationFromStorage();
    if (cached) {
      setLocation(cached);
      return;
    }

    let active = true;
    lookUpLocation().then((found) => {
      if (active && found) setLocation(found);
    });
    return () => {
      active = false;
    };
  }, []);

  return location;
};

export default useLocationTracking;
