import type { Metadata } from "next";
import Link from "next/link";
import LegalPage from "apps/user-ui/src/shared/modules/legal/legal-page";
import { COMPANY, POLICY } from "apps/user-ui/src/shared/modules/legal/company";

export const metadata: Metadata = { title: "Seller Terms | Ebuy" };

const naira = (amount: number) => `₦${amount.toLocaleString("en-NG")}`;

const SellerTermsPage = () => (
  <LegalPage
    title="Seller Terms"
    intro={
      <p>
        These terms apply to everyone who opens a shop on Ebuy, in addition to our{" "}
        <Link href="/terms" className="text-brand underline">Terms of Service</Link>. By creating a seller account you
        agree to them.
      </p>
    }
  >
    <h2>Opening a shop</h2>
    <ul>
      <li>
        You must give true details about yourself and your business, and a bank account in your own or your
        business&apos;s name for payouts.
      </li>
      <li>Ebuy reviews new sellers. Your shop is shown to buyers only once it has been verified.</li>
    </ul>

    <h2>Your products</h2>
    <ul>
      <li>
        You may only sell products you have the right to sell, that are legal in Nigeria, and that you can deliver.
        Counterfeit, stolen, unsafe or prohibited goods are not allowed.
      </li>
      <li>
        Titles, descriptions, photos, prices and stock must be accurate and kept up to date. Use only photos you own or
        may use.
      </li>
      <li>Ebuy may take down a product that breaks these rules, and tells you why.</li>
    </ul>

    <h2>Orders and delivery</h2>
    <ul>
      <li>Pack and send each order promptly, and update its progress on your Orders page.</li>
      <li>
        Set your delivery prices in Settings: within your state, within your region, and to the rest of Nigeria (or
        choose not to deliver there). Without them, buyers are charged {naira(POLICY.flatDeliveryNaira)} for delivery from
        your shop.
      </li>
      <li>Use buyers&apos; details only to fulfil and support their orders, and keep them safe.</li>
      <li>Never ask a buyer to pay outside Ebuy.</li>
    </ul>

    <h2>Cancellations, returns and disputes</h2>
    <p>
      Answer buyers&apos; requests within {POLICY.answerDays} days, and follow our{" "}
      <Link href="/returns" className="text-brand underline">Returns and Refunds</Link> policy. If a buyer takes a
      request to Ebuy, we decide it from what both sides send, and you agree to that decision for the purpose of
      payouts.
    </p>

    <h2>Fees and payouts</h2>
    <ul>
      <li>
        {COMPANY.name} keeps a commission of {POLICY.commissionPercent}% of the price of the goods you sell, after any
        discount. Delivery charges are not part of the commission.
      </li>
      <li>
        <strong>Orders paid online:</strong> if your bank account is connected through Paystack, Paystack sends your
        share to it when the buyer pays, on Paystack&apos;s settlement times. Otherwise Ebuy keeps your share and pays it
        to your bank account after the order is delivered and the return and dispute periods have passed.
      </li>
      <li>
        <strong>Pay on delivery orders:</strong> the buyer pays the full amount on delivery, and you owe Ebuy its
        commission on those goods; we may take it from your other payouts.
      </li>
      <li>
        If a buyer is refunded, the refunded amount comes out of your share of that order. If you were already paid,
        you must pay it back, and we may take it from your later payouts.
      </li>
      <li>You are responsible for your own taxes on your sales.</li>
    </ul>

    <h2>Suspension and closing your shop</h2>
    <ul>
      <li>
        Ebuy may suspend a shop that breaks these terms or puts buyers at risk, and tells you why unless the law prevents
        it.
      </li>
      <li>
        You can close your shop in Settings and restore it within 30 days. Orders already placed must still be completed
        or refunded.
      </li>
    </ul>

    <h2>Changes</h2>
    <p>
      We may update these terms. We will tell you at least 14 days before a change to fees applies.
    </p>
  </LegalPage>
);

export default SellerTermsPage;
