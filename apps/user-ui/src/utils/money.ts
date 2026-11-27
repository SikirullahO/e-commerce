/**
 * Formats a major-unit amount from the API for display, e.g. 4500.1 in NGN
 * becomes "₦4,500.10". Uses the currency's own number of decimal places.
 */
export const formatMoney = (amount: number, currency = "NGN"): string => {
  try {
    return new Intl.NumberFormat("en-NG", { style: "currency", currency }).format(amount);
  } catch {
    // Unknown currency code: show the amount with the code instead.
    return `${currency} ${amount.toFixed(2)}`;
  }
};
