import { ValidationError } from "@packages/error-handler";
import { parseShopImageKind, parseShopProfileInput } from "./shop-profile.validation";

const valid = {
  name: "  Ada Store ",
  bio: "Handmade goods from Lagos",
  address: "12 Allen Ave, Ikeja",
  openingHours: "Mon-Sat 9-6",
  website: "https://ada.example.com",
  socialLinks: [{ type: "instagram", url: "https://instagram.com/ada" }],
};

describe("parseShopProfileInput", () => {
  it("trims and accepts a complete profile", () => {
    expect(parseShopProfileInput(valid)).toEqual({
      name: "Ada Store",
      bio: "Handmade goods from Lagos",
      address: "12 Allen Ave, Ikeja",
      openingHours: "Mon-Sat 9-6",
      website: "https://ada.example.com/",
      socialLinks: [{ type: "instagram", url: "https://instagram.com/ada" }],
    });
  });

  it("treats an empty website as none and drops repeated links", () => {
    const parsed = parseShopProfileInput({
      ...valid,
      website: " ",
      socialLinks: [
        { type: "x", url: "https://x.com/ada" },
        { type: "x", url: "https://x.com/ada" },
      ],
    });
    expect(parsed.website).toBeNull();
    expect(parsed.socialLinks).toHaveLength(1);
  });

  it.each([
    [{ ...valid, name: "" }, "Shop name is required."],
    [{ ...valid, bio: Array(101).fill("word").join(" ") }, "Bio must be 100 words or fewer."],
    [{ ...valid, website: "javascript:alert(1)" }, "Website must be a full web address starting with https://"],
    [{ ...valid, website: "ada.example.com" }, "Website must be a full web address starting with https://"],
    [{ ...valid, socialLinks: [{ type: "myspace", url: "https://myspace.com/a" }] }, "Social link type must be one of: facebook, instagram, x, tiktok, youtube, linkedin, whatsapp."],
    [{ ...valid, socialLinks: [{ type: "x", url: "data:text/html,hi" }] }, "The x link must be a full web address starting with https://"],
    [{ ...valid, socialLinks: "https://x.com" }, "Social links must be a list."],
  ])("rejects %#", (body, message) => {
    expect(() => parseShopProfileInput(body)).toThrow(new ValidationError(message));
  });

  it("limits the number of social links", () => {
    const links = Array.from({ length: 9 }, (_, i) => ({ type: "x", url: `https://x.com/${i}` }));
    expect(() => parseShopProfileInput({ ...valid, socialLinks: links })).toThrow(ValidationError);
  });
});

describe("parseShopImageKind", () => {
  it("accepts only avatar and cover", () => {
    expect(parseShopImageKind("avatar")).toBe("avatar");
    expect(parseShopImageKind("cover")).toBe("cover");
    expect(() => parseShopImageKind("banner")).toThrow(ValidationError);
  });
});
