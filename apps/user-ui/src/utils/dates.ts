/**
 * Dates are stored in UTC and shown in Nigerian time, with a fixed time zone
 * so the server and the browser render the same text.
 */
export const formatDate = (iso: string | Date) =>
  new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeZone: "Africa/Lagos" }).format(
    new Date(iso),
  );
