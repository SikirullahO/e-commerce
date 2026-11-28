/** Returns the URL only if it is an http(s) address, so stored text cannot become a script link. */
export const safeExternalUrl = (value: string | null | undefined): string | null => {
  if (!value) return null;
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`;
  try {
    const url = new URL(candidate);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
};

/** A short label for a link: its host without "www.". */
export const linkHost = (url: string) => new URL(url).hostname.replace(/^www\./, "");
