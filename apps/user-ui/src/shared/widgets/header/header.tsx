"use client";
import Link from "next/link";
import React, { useState } from "react";
import { HeartIcon, Search, ShoppingBag } from "lucide-react";
import { ProfileIcon } from "../../../assets/svgs/profile-icon";
import { CartIcon } from "../../../assets/svgs/cart-icon";
import HeaderBottom from "./header-bottom";
import useUser from "apps/user-ui/src/hooks/useUser";
import NotificationBell from "apps/user-ui/src/shared/modules/notifications/notification-bell";
import InboxButton from "apps/user-ui/src/shared/modules/chat/inbox-button";
import axiosInstance from "apps/user-ui/src/utils/axiosInstance";
import { useStore } from "apps/user-ui/src/store";
import useCart from "apps/user-ui/src/hooks/useCart";

const Header = () => {
  const { user, isLoading } = useUser();

  const [searchQuery, setSearchQuery] = useState("");
  const wishlist = useStore((state: any) => state.wishlist);
  const { itemCount } = useCart();
  const [suggestions, setSuggestions] = useState<any[]>([]);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);

  const handleSearchClick = async () => {
    if (!searchQuery.trim()) {
      return;
    }
    setLoadingSuggestions(true);
    try {
      const res = await axiosInstance.get(
        `/product/api/search-products?q=${encodeURIComponent(searchQuery)}`,
      );
      setSuggestions(res.data.products.slice(0, 10));
    } catch (error) {
      console.error("Error fetching search suggestions:", error);
    } finally {
      setLoadingSuggestions(false);
    }
  };
  return (
    <div className="w-full bg-white">
      {/* Phones: logo and icons on one row, the search box full width below. */}
      <div className="w-[92%] md:w-[80%] py-3 md:py-5 m-auto flex flex-wrap md:flex-nowrap items-center justify-between gap-x-4 gap-y-3">
        <div className="order-1">
          <Link href={"/"} className="flex items-center gap-2" aria-label="Ebuy home">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-400 text-brand">
              <ShoppingBag size={22} strokeWidth={2.25} aria-hidden="true" />
            </span>
            <span className="font-Poppins text-3xl font-bold tracking-tight text-brand">Ebuy</span>
          </Link>
        </div>

        {/* Search Input */}
        <form
          role="search"
          className="order-3 md:order-2 w-full md:w-[50%] relative"
          onSubmit={(event) => {
            event.preventDefault();
            handleSearchClick();
          }}
        >
          <label htmlFor="site-search" className="sr-only">
            Search for products
          </label>
          <input
            id="site-search"
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search for products..."
            className="w-full pl-4 pr-16 font-Poppins border-2 border-[#3489FF] rounded-lg outline-none h-[50px] focus:ring-2 focus:ring-blue-200"
          />
          <button
            type="submit"
            aria-label="Search"
            className="w-[56px] flex items-center justify-center h-[50px] bg-[#3489FF] hover:bg-blue-600 rounded-r-lg absolute top-0 right-0"
          >
            <Search color="#fff" size={20} />
          </button>

          {/* Search Suggestions Dropdown */}
          {suggestions.length > 0 && (
            <div className="absolute top-[60px] left-0 w-full bg-white border border-gray-300 rounded-md shadow-lg z-10 max-h-[300px] overflow-y-auto">
              {suggestions.map((item) => (
                <Link
                  key={item.id}
                  href={`/product/${item.slug}`}
                  onClick={() => {
                    setSuggestions([]);
                    setSearchQuery("");
                  }}
                  className="block px-4 py-2 hover:bg-gray-100"
                >
                  {item.title}
                </Link>
              ))}
            </div>
          )}

          {loadingSuggestions && (
            <div className="absolute top-[60px] left-0 w-full bg-white border border-gray-300 rounded-md shadow-lg z-10 p-4">
              Searching ...
            </div>
          )}
        </form>

        {/* Profile and Cart Icons */}
        <div className="order-2 md:order-3 flex items-center gap-4 md:gap-8 md:pb-2">
          <div className="flex items-center gap-2">
            {!isLoading && user ? (
              <>
                <Link
                  href={"/profile"}
                  aria-label="My account"
                  className="border-2 w-10 h-10 md:w-[50px] md:h-[50px] flex items-center justify-center rounded-full border-[#010f1c1a]"
                >
                  <ProfileIcon />
                </Link>
                <Link href={"/profile"} className="hidden sm:block">
                  <span className="block font-medium">Hello,</span>
                  <span className="font-semibold">
                    {user?.name?.split(" ")[0]}
                  </span>
                </Link>
              </>
            ) : (
              <>
                <Link
                  href={"/login"}
                  aria-label="Sign in"
                  className="border-2 w-10 h-10 md:w-[50px] md:h-[50px] flex items-center justify-center rounded-full border-[#010f1c1a]"
                >
                  <ProfileIcon />
                </Link>
                <Link href={"/login"} className="hidden sm:block">
                  <span className="block font-medium">Hello,</span>
                  <span className="font-semibold">
                    {isLoading ? "..." : "Sign In"}
                  </span>
                </Link>
              </>
            )}
          </div>

          {/* Wishlist and Cart Icons */}
          <div className="flex items-center gap-5">
            {!isLoading && user && <InboxButton />}
            {!isLoading && user && <NotificationBell />}
            <Link href={"/wishlist"} className="relative" aria-label="Wishlist">
              <HeartIcon />
              <div className="w-6 h-6 border-2 border-white bg-red-500 absolute rounded-full flex items-center justify-center top-[-10px] right-[-10px]">
                <span className="text-white font-medium text-sm">
                  {wishlist?.length || 0}
                </span>
              </div>
            </Link>
            <Link href={"/cart"} className="relative" aria-label={`Cart, ${itemCount} ${itemCount === 1 ? "item" : "items"}`}>
              <CartIcon />
              <div className="w-6 h-6 border-2 border-white bg-red-500 absolute rounded-full flex items-center justify-center top-[-10px] right-[-10px]">
                <span className="text-white font-medium text-sm">
                  {itemCount}
                </span>
              </div>
            </Link>
          </div>
        </div>
      </div>
      <div className="border-b border-b-[#99999938]" />
      <HeaderBottom />
    </div>
  );
};

export default Header;
