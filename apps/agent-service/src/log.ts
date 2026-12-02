/**
 * Structured logs: one JSON object per line, easy to search and to ship to a
 * log service. Callers pass ids, counts and outcomes only: never message
 * text, tool inputs, names, emails or secrets (specification §26).
 */
type Fields = Record<string, string | number | boolean | null | undefined | string[]>;

const write = (level: "info" | "warn" | "error", event: string, fields: Fields) => {
  const line = JSON.stringify({ time: new Date().toISOString(), level, service: "agent-service", event, ...fields });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
};

export const log = {
  info: (event: string, fields: Fields = {}) => write("info", event, fields),
  warn: (event: string, fields: Fields = {}) => write("warn", event, fields),
  error: (event: string, fields: Fields = {}) => write("error", event, fields),
};
