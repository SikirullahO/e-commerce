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

    const controller = new AbortController();
    fetch(LOCATION_LOOKUP_URL, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`Location lookup failed (${res.status})`);
        return res.json();
      })
      .then((data: { country_name?: string; city?: string }) => {
        const newLocation: StoredLocation = {
          country: data.country_name ?? "",
          city: data.city ?? "",
          timestamp: Date.now(),
        };
        setLocation(newLocation);
        localStorage.setItem(LOCATION_STORAGE_KEY, JSON.stringify(newLocation));
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        console.warn("Failed to fetch location:", err);
      });

    return () => controller.abort();
  }, []);

  return location;
};

export default useLocationTracking;
