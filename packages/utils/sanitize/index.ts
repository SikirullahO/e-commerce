import sanitizeHtml from "sanitize-html";

/** Allow-list matching the formatting the seller rich text editor produces. */
const RICH_TEXT_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    "p", "br", "strong", "b", "em", "i", "u", "s", "blockquote", "pre", "code",
    "h1", "h2", "h3", "h4", "ul", "ol", "li", "a", "span",
  ],
  allowedAttributes: {
    a: ["href", "target", "rel"],
    span: ["class"],
    p: ["class"],
    li: ["class", "data-list"],
  },
  allowedClasses: {
    "*": ["ql-*"],
  },
  allowedSchemes: ["http", "https", "mailto"],
  transformTags: {
    a: sanitizeHtml.simpleTransform("a", { rel: "noopener noreferrer nofollow" }),
  },
};

export const sanitizeRichText = (html: string): string =>
  sanitizeHtml(html, RICH_TEXT_OPTIONS);
