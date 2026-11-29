import React from "react";
import { ShoppingBag } from "lucide-react";

/** The Ebuy logo mark used on the storefront: an amber square with a teal bag. */
const LogoMark = ({ size = 40 }: { size?: number }) => (
  <span
    aria-hidden="true"
    style={{ width: size, height: size }}
    className="flex shrink-0 items-center justify-center rounded-xl bg-amber-400 text-brand"
  >
    <ShoppingBag size={Math.round(size * 0.55)} strokeWidth={2.25} />
  </span>
);

export default LogoMark;
