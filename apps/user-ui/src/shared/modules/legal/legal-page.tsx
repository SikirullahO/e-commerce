import Link from "next/link";
import React from "react";
import { COMPANY, POLICIES_UPDATED } from "./company";

export const LEGAL_PAGES = [
  { href: "/terms", label: "Terms of Service" },
  { href: "/privacy", label: "Privacy Policy" },
  { href: "/returns", label: "Returns and Refunds" },
  { href: "/seller-terms", label: "Seller Terms" },
];

/** How to reach Ebuy about a policy: the support email when set. */
export const ContactLine = () =>
  COMPANY.email ? (
    <>
      email us at{" "}
      <a href={`mailto:${COMPANY.email}`} className="text-brand underline">
        {COMPANY.email}
      </a>
    </>
  ) : (
    <>
      contact us from &quot;Problem with this order?&quot; on any order&apos;s page in{" "}
      <Link href="/profile?tab=orders" className="text-brand underline">
        My Orders
      </Link>
    </>
  );

/** A policy page: title, date, its sections, and links to the other policies. */
const LegalPage = ({ title, intro, children }: { title: string; intro: React.ReactNode; children: React.ReactNode }) => (
  <div className="md:w-[80%] w-[90%] mx-auto py-10 grid gap-10 lg:grid-cols-[1fr_16rem]">
    <article className="max-w-3xl text-gray-700 leading-relaxed [&_h2]:mt-8 [&_h2]:mb-2 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:text-gray-900 [&_li]:ml-5 [&_li]:list-disc [&_li]:mt-1 [&_p]:mt-3">
      <h1 className="font-Poppins text-3xl font-bold text-gray-900">{title}</h1>
      <p className="text-sm text-gray-500">Last updated {POLICIES_UPDATED}</p>
      <div className="mt-4">{intro}</div>
      {children}
      <h2>Who we are</h2>
      <p>
        {COMPANY.name}
        {COMPANY.address ? `, ${COMPANY.address}` : ""}, runs the Ebuy marketplace. For any question about this
        policy, <ContactLine />.
      </p>
    </article>
    <nav aria-label="Other policies" className="lg:pt-14">
      <h2 className="font-semibold text-gray-900">Other policies</h2>
      <ul className="mt-2 space-y-2 text-sm">
        {LEGAL_PAGES.map((page) => (
          <li key={page.href}>
            <Link href={page.href} className="text-brand hover:underline">
              {page.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  </div>
);

export default LegalPage;
