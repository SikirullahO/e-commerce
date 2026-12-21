import Link from "next/link";
import React from "react";
import { ShieldCheck, ShoppingBag, Truck, Wallet } from "lucide-react";

const sellerUrl = process.env.NEXT_PUBLIC_SELLER_UI_LINK ?? "";

const COLUMNS = [
  {
    title: "Shop",
    links: [
      { label: "All products", href: "/products" },
      { label: "Shops", href: "/shops" },
      { label: "Offers", href: "/offers" },
    ],
  },
  {
    title: "My account",
    links: [
      { label: "Account", href: "/profile" },
      { label: "My orders", href: "/profile?tab=orders" },
      { label: "Wishlist", href: "/wishlist" },
      { label: "Cart", href: "/cart" },
    ],
  },
  {
    title: "Sell on Ebuy",
    links: [
      { label: "Become a seller", href: `${sellerUrl}/signup` },
      { label: "Seller login", href: `${sellerUrl}/login` },
      { label: "Seller Terms", href: "/seller-terms" },
    ],
  },
  {
    title: "Policies",
    links: [
      { label: "Terms of Service", href: "/terms" },
      { label: "Privacy Policy", href: "/privacy" },
      { label: "Returns and Refunds", href: "/returns" },
    ],
  },
];

const PROMISES = [
  { icon: ShieldCheck, text: "Payments secured by Paystack" },
  { icon: Wallet, text: "Pay on delivery where offered" },
  { icon: Truck, text: "Track every order" },
];

const Footer = () => (
  <footer className="bg-brand-dark text-white/80 mt-auto">
    <div className="border-b border-white/10">
      <ul className="md:w-[80%] w-[90%] mx-auto py-6 grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
        {PROMISES.map(({ icon: Icon, text }) => (
          <li key={text} className="flex items-center gap-3">
            <Icon size={20} className="text-amber-300 shrink-0" aria-hidden="true" />
            {text}
          </li>
        ))}
      </ul>
    </div>

    <div className="md:w-[80%] w-[90%] mx-auto py-10 grid grid-cols-2 md:grid-cols-5 gap-8">
      <div className="col-span-2 md:col-span-1">
        <Link href="/" className="flex items-center gap-2 text-white" aria-label="Ebuy home">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-400 text-brand">
            <ShoppingBag size={20} aria-hidden="true" />
          </span>
          <span className="font-Poppins text-2xl font-bold">Ebuy</span>
        </Link>
        <p className="mt-3 text-sm max-w-xs">
          A marketplace for quality products from trusted sellers across Nigeria.
        </p>
      </div>

      {COLUMNS.map((column) => (
        <nav key={column.title} aria-label={column.title}>
          <h2 className="font-semibold text-white">{column.title}</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {column.links.map((link) => (
              <li key={link.label}>
                <Link href={link.href} className="hover:text-amber-300">
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      ))}
    </div>

    <p className="border-t border-white/10 py-5 text-center text-xs text-white/60">
      © {new Date().getUTCFullYear()} Ebuy. All rights reserved.
    </p>
  </footer>
);

export default Footer;
