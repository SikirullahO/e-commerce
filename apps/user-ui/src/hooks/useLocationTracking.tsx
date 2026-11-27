"use client";

import { useEffect, useState } from "react";

const LOCATION_STORAGE_KEY = "user_location";
const LOCATION_EXPIRY_DAYS = 20;

const getLocationFromStorage = () => {
  if (typeof window === "undefined") return null;
  const location = localStorage.getItem(LOCATION_STORAGE_KEY);
  if (!location) return null;

  const parsedData = JSON.parse(location);
  const expiryDate = LOCATION_EXPIRY_DAYS * 24 * 60 * 60 * 1000;
  const isExpired = Date.now() - parsedData.timestamp > expiryDate;

  return isExpired ? null : parsedData;
};

const useLocationTracking = () => {
  const [location, setLocation] = useState<{
    country: string;
    city: string;
  } | null>(getLocationFromStorage());

  useEffect(() => {
    if (location) return; // If we already have location, do nothing

    fetch("https://ip-api.com/json/")
      .then((res) => res.json())
      .then((data) => {
        const newLocation = {
          country: data?.country,
          city: data?.city,
          timestamp: Date.now(),
        };
        setLocation(newLocation);
        localStorage.setItem(LOCATION_STORAGE_KEY, JSON.stringify(newLocation));
      })
      .catch((err) => {
        console.error("Failed to fetch location:", err);
      });
  }, []);

  return location;
};

export default useLocationTracking;
