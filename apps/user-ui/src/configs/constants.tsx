export const navItems: NavItemsTypes[] = [
  {
    title: "Home",
    href: "/",
  },
  {
    title: "Products",
    href: "/products",
  },
  {
    title: "Shops",
    href: "/shops",
  },
  {
    title: "Offers",
    href: "/offers",
  },
  {
    title: "Become a Seller",
    // The seller dashboard is a separate app.
    href: `${process.env.NEXT_PUBLIC_SELLER_UI_LINK ?? ""}/signup`,
  },
];
