import { ValidationError } from "@packages/error-handler";
import { parseReviewInput } from "./review.validation";

describe("parseReviewInput", () => {
  it("accepts a rating with trimmed text", () => {
    expect(parseReviewInput({ rating: 4, review: "  Good value  " })).toEqual({
      rating: 4,
      review: "Good value",
    });
  });

  it("accepts a rating sent as a string and treats blank text as no review", () => {
    expect(parseReviewInput({ rating: "5", review: "   " })).toEqual({ rating: 5, review: null });
    expect(parseReviewInput({ rating: 1 })).toEqual({ rating: 1, review: null });
  });

  it("removes control characters and collapses long runs of blank lines", () => {
    expect(parseReviewInput({ rating: 3, review: "Fine\u0000\u0007\r\n\r\n\r\n\r\nworks" })).toEqual({
      rating: 3,
      review: "Fine\n\nworks",
    });
  });

  it("keeps HTML as plain text for the page to escape", () => {
    expect(parseReviewInput({ rating: 2, review: "<script>alert(1)</script>" }).review).toBe(
      "<script>alert(1)</script>",
    );
  });

  it.each([
    [{}, "Choose a rating from 1 to 5 stars."],
    [{ rating: 0 }, "Choose a rating from 1 to 5 stars."],
    [{ rating: 6 }, "Choose a rating from 1 to 5 stars."],
    [{ rating: 4.5 }, "Choose a rating from 1 to 5 stars."],
    [{ rating: "five" }, "Choose a rating from 1 to 5 stars."],
    [{ rating: true }, "Choose a rating from 1 to 5 stars."],
    [{ rating: [5] }, "Choose a rating from 1 to 5 stars."],
    [{ rating: " 5 " }, "Choose a rating from 1 to 5 stars."],
    [{ rating: "6" }, "Choose a rating from 1 to 5 stars."],
    [{ rating: 4, review: 42 }, "The review must be text."],
    [{ rating: 4, review: "x".repeat(2001) }, "Reviews can be at most 2000 characters."],
  ])("rejects case %#", (body, message) => {
    expect(() => parseReviewInput(body)).toThrow(new ValidationError(message));
  });
});
