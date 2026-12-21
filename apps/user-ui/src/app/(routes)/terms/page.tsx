import type { Metadata } from "next";
import Link from "next/link";
import LegalPage, { ContactLine } from "apps/user-ui/src/shared/modules/legal/legal-page";
import { COMPANY, POLICY } from "apps/user-ui/src/shared/modules/legal/company";

export const metadata: Metadata = { title: "Terms of Service | Ebuy" };

const naira = (amount: number) => `₦${amount.toLocaleString("en-NG")}`;

const TermsPage = () => (
  <LegalPage
    title="Terms of Service"
    intro={
      <p>
        These terms apply when you use Ebuy to browse, buy, or talk to sellers. By creating an account or placing an
        order you agree to them. Please read them with our <Link href="/privacy" className="text-brand underline">Privacy
        Policy</Link> and <Link href="/returns" className="text-brand underline">Returns and Refunds</Link> policy.
      </p>
    }
  >
    <h2>What Ebuy is</h2>
    <p>
      Ebuy is a marketplace. Independent sellers list and sell their own products in their own shops; {COMPANY.name}{" "}
      runs the website, takes payments for online orders, and helps settle problems between buyers and sellers. When you
      buy a product, you buy it from the seller whose shop it is in. Sellers are responsible for their products, their
      descriptions and photos, and for sending your order.
    </p>

    <h2>Your account</h2>
    <ul>
      <li>You must be 18 or older, and give your real name, email address and phone number.</li>
      <li>Keep your password to yourself. You are responsible for what is done with your account.</li>
      <li>Tell us straight away if you think someone else has used your account.</li>
    </ul>

    <h2>Prices, payment and delivery</h2>
    <ul>
      <li>Prices are in naira and include the seller&apos;s price only. Delivery is added at checkout, before you pay.</li>
      <li>
        Each shop in your order charges its own delivery: its own prices for your state, or {naira(POLICY.flatDeliveryNaira)}{" "}
        if it has not set any. You see the total before you confirm.
      </li>
      <li>
        Online payments are made through Paystack. We never see or store your full card details. An order counts as paid
        only once Paystack confirms the payment to us.
      </li>
      <li>
        If you do not finish paying for an online order within {POLICY.reservationMinutes} minutes, the products are
        released and the order is not placed.
      </li>
      <li>Pay on delivery is available only where the seller offers it. Please pay the delivery agent the amount shown.</li>
      <li>A discount code applies only to the products and shop it was made for, while it is valid.</li>
      <li>
        Delivery times are the seller&apos;s estimates. You can follow each step of your order (packed, shipped, out for
        delivery, delivered) in My Orders.
      </li>
    </ul>

    <h2>Cancellations, returns and problems</h2>
    <p>
      You can cancel an order before it ships, return items that arrive damaged, wrong or not as described, and ask
      Ebuy to step in if you and the seller cannot agree. How and when is set out in our{" "}
      <Link href="/returns" className="text-brand underline">Returns and Refunds</Link> policy.
    </p>

    <h2>Reviews, messages and what you post</h2>
    <ul>
      <li>Only buyers who received a product can review it. Reviews must be honest and about the product or shop.</li>
      <li>
        Do not post anything unlawful, abusive, misleading, or someone else&apos;s private information, and do not use
        messages to arrange payment outside Ebuy. Payments made outside Ebuy are not protected by our refund process.
      </li>
      <li>We may remove content that breaks these rules. You can report a seller&apos;s message to us from the chat.</li>
    </ul>

    <h2>The shopping assistant</h2>
    <p>
      The assistant can answer questions about products and help you fill your cart. It can make mistakes, so check the
      product page before you buy. It never buys anything or changes your cart without you confirming first.
    </p>

    <h2>Things you must not do</h2>
    <ul>
      <li>Use Ebuy for fraud, or to buy or sell anything illegal.</li>
      <li>Try to get into other people&apos;s accounts, or to break, overload or copy the website.</li>
      <li>Use automated tools to place orders or collect information from Ebuy.</li>
    </ul>
    <p>We may suspend or close an account that breaks these terms, and tell you why unless the law prevents it.</p>

    <h2>Our responsibility</h2>
    <p>
      We work to keep Ebuy available and safe, but we cannot promise it will always be free of interruptions or errors.
      Nothing in these terms limits rights you have under Nigerian consumer protection law, including the Federal
      Competition and Consumer Protection Act. Where the law allows, we are not responsible for losses that we could not
      reasonably have foreseen, or for what sellers do outside Ebuy.
    </p>

    <h2>Changes and the law</h2>
    <p>
      We may update these terms. If a change matters to you, we will tell you before it applies. These terms are
      governed by the laws of the Federal Republic of Nigeria. If you have a complaint, please <ContactLine /> first so
      we can try to put it right.
    </p>
  </LegalPage>
);

export default TermsPage;
