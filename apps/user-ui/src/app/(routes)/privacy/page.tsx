import type { Metadata } from "next";
import Link from "next/link";
import LegalPage, { ContactLine } from "apps/user-ui/src/shared/modules/legal/legal-page";
import { COMPANY, POLICY } from "apps/user-ui/src/shared/modules/legal/company";

export const metadata: Metadata = { title: "Privacy Policy | Ebuy" };

const PrivacyPage = () => (
  <LegalPage
    title="Privacy Policy"
    intro={
      <p>
        This policy explains what personal data Ebuy collects, why, who sees it, how long we keep it, and your rights
        under the Nigeria Data Protection Act 2023. {COMPANY.name} is the data controller.
      </p>
    }
  >
    <h2>What we collect</h2>
    <ul>
      <li>
        <strong>Your account:</strong> name, email address, phone number, and your password (stored only as a secure
        hash we cannot read).
      </li>
      <li>
        <strong>Delivery addresses</strong> you save.
      </li>
      <li>
        <strong>Orders and payments:</strong> what you bought, from which shops, prices, and payment status. Card details
        go straight to Paystack; we never receive your full card number.
      </li>
      <li>
        <strong>Your activity on Ebuy:</strong> products you view, add to your cart or wishlist, and buy, used for
        suggestions you can turn off (see below).
      </li>
      <li>
        <strong>Messages</strong> with sellers, reviews you write, and cancellation, return or dispute requests.
      </li>
      <li>
        <strong>Conversations with the shopping assistant</strong>, and preferences it remembers if you allow it.
      </li>
      <li>
        <strong>Technical data:</strong> your IP address and browser details in our security logs, and the cookies that
        keep you signed in.
      </li>
    </ul>

    <h2>Why we use it</h2>
    <ul>
      <li>To run your account and deliver your orders (needed to fulfil our contract with you).</li>
      <li>To take payments, prevent fraud and keep Ebuy secure (our legitimate interests and legal duties).</li>
      <li>To settle cancellations, returns and disputes fairly.</li>
      <li>To send you emails about your account and orders, such as sign-up codes and password resets.</li>
      <li>To suggest products you may like, only while personalised suggestions are on (your choice).</li>
      <li>To keep records the law requires, such as tax and accounting records.</li>
    </ul>
    <p>We do not sell your personal data, and we do not use it for advertising by other companies.</p>

    <h2>Who sees it</h2>
    <ul>
      <li>
        <strong>The sellers you buy from</strong> see your name, phone number and delivery address for that order, and the
        messages you send them. They may only use them to fulfil and support your order.
      </li>
      <li>
        <strong>Service providers</strong> who work for us: Paystack (payments), our email provider, ImageKit (product
        photos), OpenAI (answers from the shopping assistant; your conversation is sent to it to write each answer), and
        our hosting provider. They may use your data only to provide their service to us.
      </li>
      <li>
        <strong>Authorities</strong>, when the law requires it.
      </li>
    </ul>
    <p>
      Some of these providers process data outside Nigeria. When that happens we rely on the safeguards the Nigeria Data
      Protection Act allows, such as contracts that protect your data.
    </p>

    <h2>How long we keep it</h2>
    <ul>
      <li>Your account data, for as long as your account is open.</li>
      <li>Orders and payment records, for as long as tax and accounting law requires, even after an account is closed.</li>
      <li>Notifications, for {POLICY.notificationDays} days.</li>
      <li>
        Shopping assistant conversations, until {POLICY.assistantConversationDays} days after you last use them; what the
        assistant remembers about your preferences, until {POLICY.assistantMemoryDays} days after it was last used.
      </li>
      <li>Your browsing activity, until you delete it or turn personalised suggestions off.</li>
    </ul>

    <h2>Your choices and rights</h2>
    <ul>
      <li>
        In your <Link href="/profile" className="text-brand underline">account</Link> you can update your details and
        addresses, turn personalised suggestions off, delete your browsing history, and see or delete what the shopping
        assistant remembers.
      </li>
      <li>
        You have the right to ask for a copy of your data, to correct it, to have it deleted, to object to or restrict how
        we use it, to withdraw consent you gave, and to receive your data in a portable form. To use these rights, or to
        close your account, <ContactLine />. We answer within 30 days.
      </li>
      <li>
        If you are not satisfied with our answer, you can complain to the Nigeria Data Protection Commission.
      </li>
    </ul>

    <h2>Security</h2>
    <p>
      Connections to Ebuy are encrypted, passwords are stored as secure hashes, and access to personal data is limited to
      the staff who need it, and administrators&apos; actions are recorded. If a breach puts your rights at risk, we will tell
      you and the Commission as the law requires.
    </p>

    <h2>Children</h2>
    <p>Ebuy is not for people under 18, and we do not knowingly collect their data.</p>

    <h2>Changes</h2>
    <p>We will post any change to this policy here, and tell you directly if it affects how we use your data.</p>
  </LegalPage>
);

export default PrivacyPage;
