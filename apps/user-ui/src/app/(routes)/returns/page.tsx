import type { Metadata } from "next";
import Link from "next/link";
import LegalPage from "apps/user-ui/src/shared/modules/legal/legal-page";
import { COMPANY, POLICY } from "apps/user-ui/src/shared/modules/legal/company";

export const metadata: Metadata = { title: "Returns and Refunds | Ebuy" };

const ReturnsPage = () => (
  <LegalPage
    title="Returns and Refunds"
    intro={
      <p>
        Every order is from a seller&apos;s shop, and you deal with that seller first. If you cannot agree, Ebuy decides.
        You can do everything below from the order&apos;s page in{" "}
        <Link href="/profile?tab=orders" className="text-brand underline">My Orders</Link>.
      </p>
    }
  >
    <h2>Cancelling an order</h2>
    <ul>
      <li>
        <strong>Pay on delivery:</strong> you can cancel the whole order straight away, as long as none of its shops
        has shipped anything yet.
      </li>
      <li>
        <strong>Paid online:</strong> you can ask the seller to cancel before it ships. If the seller accepts, you get a
        full refund for that shop&apos;s part of the order, including its delivery charge.
      </li>
      <li>Once an order has shipped it cannot be cancelled, but you may be able to return it.</li>
    </ul>

    {POLICY.returnWindowDays > 0 ? (
      <>
        <h2>Returning an item</h2>
        <ul>
          <li>
            You can ask for a return within {POLICY.returnWindowDays} days of delivery if an item arrived damaged, wrong, not
            as described, or with parts missing.
          </li>
          <li>Say what is wrong when you ask. The seller answers your request.</li>
          <li>If the seller agrees, return the item as they ask. The refund is made once the return is completed.</li>
          <li>
            A return refunds the price you paid for the returned items, after any discount. The delivery charge is not
            refunded.
          </li>
        </ul>

        <h2>When you and the seller cannot agree</h2>
        <ul>
          <li>
            If the seller declines your request, you can take it to Ebuy within {POLICY.escalationDays} days. If the seller
            does not answer within {POLICY.answerDays} days, you can take it to Ebuy straight away.
          </li>
          <li>
            You can also open a dispute within {POLICY.returnWindowDays} days of delivery, for example if an order marked as
            delivered never arrived.
          </li>
          <li>
            Ebuy looks at what both sides sent and decides: a full or partial refund to you, or payment to the seller.
          </li>
        </ul>
      </>
    ) : (
      <>
        <h2>Returning an item</h2>
        <p>
          Returns and disputes cannot be opened from My Orders at the moment. If an item arrived damaged, wrong, not as
          described, or with parts missing, contact us{COMPANY.email ? ` at ${COMPANY.email}` : ""} and we will sort it
          out with the seller.
        </p>
      </>
    )}

    <h2>How refunds are paid</h2>
    <ul>
      <li>Orders paid online are refunded to the card or account you paid with, through Paystack.</li>
      <li>For pay on delivery orders, we arrange the refund with you directly.</li>
      <li>Banks can take several working days to show a refund on your statement.</li>
    </ul>

    <h2>Your legal rights</h2>
    <p>
      This policy adds to your rights under Nigerian consumer protection law; it does not take any of them away.
    </p>
  </LegalPage>
);

export default ReturnsPage;
