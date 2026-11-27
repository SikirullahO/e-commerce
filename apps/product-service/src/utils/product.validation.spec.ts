import { ValidationError } from "@packages/error-handler";
import {
  MAX_IMAGE_BYTES,
  MAX_PAGE_SIZE,
  parseDiscountCodeInput,
  parseImageDataUrl,
  parsePagination,
  parseProductInput,
} from "./product.validation";

const validProduct = (overrides: Record<string, unknown> = {}) => ({
  title: "Wireless Mouse",
  slug: "wireless-mouse",
  short_description: "A comfortable mouse",
  detailed_description: "<p>Details</p>",
  category: "Electronics",
  subCategory: "Accessories",
  tags: "mouse, wireless",
  stock: "10",
  regular_price: "50",
  sale_price: "40",
  cash_on_delivery: "yes",
  images: [{ fileId: "file-1", file_url: "https://ik.imagekit.io/x/1.jpg" }, null],
  discountCodes: [],
  ...overrides,
});

describe("parseProductInput", () => {
  it("normalizes a valid payload", () => {
    const result = parseProductInput(validProduct());

    expect(result.slug).toBe("wireless-mouse");
    expect(result.tags).toEqual(["mouse", "wireless"]);
    expect(result.stock).toBe(10);
    expect(result.currency).toBe("NGN");
    expect(result.salePriceMinor).toBe(4000);
    expect(result.regularPriceMinor).toBe(5000);
    expect(result.cashOnDelivery).toBe(true);
    expect(result.images).toEqual([
      { fileId: "file-1", url: "https://ik.imagekit.io/x/1.jpg" },
    ]);
    expect(result.status).toBe("Active");
  });

  it("converts prices to exact minor units", () => {
    const result = parseProductInput(
      validProduct({ regular_price: "4.35", sale_price: 1.1 }),
    );
    expect(result.regularPriceMinor).toBe(435);
    expect(result.salePriceMinor).toBe(110);
  });

  it("accepts a stock of zero", () => {
    expect(parseProductInput(validProduct({ stock: "0" })).stock).toBe(0);
  });

  it("treats a missing discount code list as empty", () => {
    const body = validProduct();
    delete (body as Record<string, unknown>).discountCodes;
    expect(parseProductInput(body).discountCodeIds).toEqual([]);
  });

  it.each([
    ["negative stock", { stock: "-1" }],
    ["fractional stock", { stock: "1.5" }],
    ["zero price", { regular_price: "0" }],
    ["sale above regular", { sale_price: "60" }],
    ["no images", { images: [null] }],
    ["no tags", { tags: "" }],
    ["too many decimals", { sale_price: "39.999" }],
    ["non-UUID discount code", { discountCodes: ["64b7f0c2a1b2c3d4e5f60718"] }],
    ["unsupported currency", { currency: "XYZ" }],
    ["invalid slug", { slug: "Bad Slug!" }],
    ["missing title", { title: "  " }],
  ])("rejects %s", (_label, overrides) => {
    expect(() => parseProductInput(validProduct(overrides))).toThrow(
      ValidationError,
    );
  });

  it("strips script tags from the detailed description", () => {
    const result = parseProductInput(
      validProduct({
        detailed_description: '<p>Hi</p><script>alert(1)</script><img src=x onerror="x()">',
      }),
    );
    expect(result.detailedDescription).toBe("<p>Hi</p>");
  });

  it("only allows Draft or Active status", () => {
    expect(parseProductInput(validProduct({ status: "Draft" })).status).toBe("Draft");
    expect(parseProductInput(validProduct({ status: "Pending" })).status).toBe("Active");
  });

  it("keeps only complete specifications and non-empty properties", () => {
    const result = parseProductInput(
      validProduct({
        custom_specifications: [
          { name: "Weight", value: "90g" },
          { name: "Battery", value: "" },
        ],
        customProperties: [
          { label: "Material", values: ["Plastic"] },
          { label: "Empty", values: [] },
        ],
      }),
    );
    expect(result.customSpecifications).toEqual([{ name: "Weight", value: "90g" }]);
    expect(result.customProperties).toEqual([
      { label: "Material", values: ["Plastic"] },
    ]);
  });
});

describe("parseDiscountCodeInput", () => {
  it("parses a percentage code exactly", () => {
    expect(
      parseDiscountCodeInput({
        public_name: "Launch",
        discountType: "percentage",
        discountValue: "12.5",
        discountCode: " launch10 ",
      }),
    ).toEqual({
      publicName: "Launch",
      code: "LAUNCH10",
      discountType: "percentage",
      percentOff: 12.5,
    });
  });

  it("parses a flat code into minor units", () => {
    expect(
      parseDiscountCodeInput({
        public_name: "Flat",
        discountType: "flat",
        discountValue: "500",
        discountCode: "FLAT500",
      }),
    ).toEqual({
      publicName: "Flat",
      code: "FLAT500",
      discountType: "flat",
      currency: "NGN",
      amountOffMinor: 50000,
    });
  });

  it.each([
    [{ discountType: "bogus", discountValue: "10" }],
    [{ discountType: "percentage", discountValue: "150" }],
    [{ discountType: "percentage", discountValue: "0" }],
    [{ discountType: "percentage", discountValue: "10.555" }],
    [{ discountType: "flat", discountValue: "0" }],
    [{ discountType: "flat", discountValue: "abc" }],
  ])("rejects invalid input %#", (overrides) => {
    expect(() =>
      parseDiscountCodeInput({
        public_name: "Sale",
        discountCode: "SALE",
        ...overrides,
      }),
    ).toThrow(ValidationError);
  });
});

describe("parseImageDataUrl", () => {
  const pngDataUrl = `data:image/png;base64,${Buffer.from("png-bytes").toString("base64")}`;

  it("accepts a supported image and keeps its extension", () => {
    const result = parseImageDataUrl(pngDataUrl);
    expect(result.extension).toBe("png");
    expect(Buffer.from(result.base64, "base64").toString()).toBe("png-bytes");
  });

  it("maps jpeg to jpg", () => {
    expect(parseImageDataUrl("data:image/jpeg;base64,AAAA").extension).toBe("jpg");
  });

  it("rejects non-image content", () => {
    expect(() => parseImageDataUrl("data:text/html;base64,PHNjcmlwdD4=")).toThrow(
      ValidationError,
    );
    expect(() => parseImageDataUrl(undefined)).toThrow(ValidationError);
  });

  it("rejects images over the size limit", () => {
    const tooBig = Buffer.alloc(MAX_IMAGE_BYTES + 1).toString("base64");
    expect(() => parseImageDataUrl(`data:image/png;base64,${tooBig}`)).toThrow(
      ValidationError,
    );
  });
});

describe("parsePagination", () => {
  it("defaults to the first page", () => {
    expect(parsePagination({})).toEqual({ page: 1, limit: 20, skip: 0 });
  });

  it("caps the page size", () => {
    expect(parsePagination({ page: "3", limit: "1000" })).toEqual({
      page: 3,
      limit: MAX_PAGE_SIZE,
      skip: 2 * MAX_PAGE_SIZE,
    });
  });

  it("ignores invalid values", () => {
    expect(parsePagination({ page: "-4", limit: "abc" })).toEqual({
      page: 1,
      limit: 20,
      skip: 0,
    });
  });
});
