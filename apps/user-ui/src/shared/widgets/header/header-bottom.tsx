"use client";

import useUser from "apps/user-ui/src/hooks/useUser";
import NotificationBell from "apps/user-ui/src/shared/modules/notifications/notification-bell";
import { CartIcon } from "../../../assets/svgs/cart-icon";
import { ProfileIcon } from "../../../assets/svgs/profile-icon";
import { navItems } from "../../../configs/constants";
import { AlignLeft, ChevronDown, HeartIcon } from "lucide-react";
import Link from "next/link";
import React, { useEffect, useState } from "react";
import { useStore } from "apps/user-ui/src/store";
import useCart from "apps/user-ui/src/hooks/useCart";
import { useQuery } from "@tanstack/react-query";
import axiosInstance from "apps/user-ui/src/utils/axiosInstance";

const HeaderBottom = () => {
  const [show, setShow] = useState(false);
  const [isSticky, setIsSticky] = useState(false);
  const [expandedCategory, setExpandedCategory] = useState<string | null>(null);
  const wishlist = useStore((state: any) => state.wishlist);
  const { itemCount } = useCart();
  const { user, isLoading } = useUser();

  const { data } = useQuery({
    queryKey: ["categories"],
    queryFn: async () => {
      const res = await axiosInstance.get("/product/api/get-categories");
      return res.data;
    },
    staleTime: 1000 * 60 * 60, // 1 hour
  });

  // Track scroll position
  useEffect(() => {
    const handleScroll = () => {
      if (window.scrollY > 100) {
        setIsSticky(true);
      } else {
        setIsSticky(false);
      }
    };

    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);
  return (
    <div
      className={`w-full transition-all duration-300 ${
        isSticky ? "fixed top-0 left-0 z-[100] bg-white shadow-lg" : "relative"
      }`}
    >
      <div
        className={`w-[92%] md:w-[80%] relative m-auto flex items-center justify-between gap-3 ${
          isSticky ? "pt-3" : "py-0"
        }`}
      >
        {/* All Dropdowns */}
        <button
          type="button"
          aria-expanded={show}
          aria-label="All departments"
          className={`shrink-0 sm:w-[260px] ${
            isSticky ? "-mb-2" : ""
          } cursor-pointer flex items-center justify-between gap-2 px-3 sm:px-5 h-[50px] bg-[#3489ff]`}
          onClick={() => setShow(!show)}
        >
          <span className="flex items-center gap-2">
            <AlignLeft color="white" aria-hidden />
            <span className="hidden sm:inline text-white font-medium">All Departments</span>
          </span>
          <ChevronDown color="white" aria-hidden />
        </button>

        {/* Dropdown menu */}
        {show && (
          <div
            className={`absolute left-0 ${
              isSticky ? "top-[70px]" : "top-[50px]"
            } w-[260px] max-w-[92vw] max-h-[400px] overflow-y-auto bg-[#f5f5f5] shadow-md rounded-md z-20`}
          >
            {data?.categories?.length > 0 ? (
              data.categories.map((cat: any, i: number) => {
                const hasSub = data.subCategories?.[cat]?.length > 0;
                const isExpanded = expandedCategory === cat;
                return (
                  <div key={i} className="relative">
                    <button
                      onClick={() => {
                        if (hasSub) {
                          setExpandedCategory((prev) =>
                            prev === cat ? null : cat,
                          );
                        } else {
                          setShow(false);
                          window.location.href = `/products?category=${cat.slug || cat}`;
                        }
                      }}
                      className="w-full text-left px-4 py-2 hover:bg-gray-200 flex items-center justify-between"
                    >
                      <span>{cat.name ?? cat}</span>
                      {hasSub ? (
                        <ChevronDown
                          className={`w-4 h-4 text-gray-500 transition ${
                            isExpanded ? "rotate-90" : ""
                          }`}
                        />
                      ) : null}
                    </button>

                    {hasSub && isExpanded && (
                      <div className="pl-4">
                        {data.subCategories?.[cat]?.map(
                          (sub: any, subIndex: number) => (
                            <Link
                              href={`/products?category=${encodeURIComponent(cat.slug || cat)}`}
                              key={subIndex}
                              className=" block w-full text-left px-4 py-2 hover:bg-gray-200"
                              onClick={() => {
                                setShow(false);
                              }}
                            >
                              {sub}
                            </Link>
                          ),
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            ) : (
              <p className="px-5 py-4 text-sm  text-gray-500">
                No categories found
              </p>
            )}
          </div>
        )}

        {/* Navigation links: on narrow screens they scroll sideways in the space beside the departments button. */}
        <nav aria-label="Main" className="flex min-w-0 flex-1 xl:flex-none items-center overflow-x-auto">
          {navItems.map((i: NavItemsTypes, index: number) => (
            <Link
              className="px-3 md:px-5 py-3 font-medium text-base md:text-lg whitespace-nowrap"
              href={i.href}
              key={index}
            >
              {i.title}
            </Link>
          ))}
        </nav>
        <div className="shrink-0">
          {/* Once scrolled, the bar keeps the account, wishlist and cart within reach (icons only on small screens). */}
          {isSticky && (
            <div className="flex items-center gap-4 lg:gap-8 pb-2">
              <div className="flex items-center gap-2">
                {!isLoading && user ? (
                  <>
                    <Link
                      href={"/profile"}
                      aria-label="My account"
                      className="flex border-2 w-10 h-10 lg:w-[50px] lg:h-[50px] items-center justify-center rounded-full border-[#010f1c1a]"
                    >
                      <ProfileIcon />
                    </Link>
                    <Link href={"/profile"} className="hidden lg:block">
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
                      className="flex border-2 w-10 h-10 lg:w-[50px] lg:h-[50px] items-center justify-center rounded-full border-[#010f1c1a]"
                    >
                      <ProfileIcon />
                    </Link>
                    <Link href={"/login"} className="hidden lg:block">
                      <span className="block font-medium">Hello,</span>
                      <span className="font-semibold">
                        {isLoading ? "..." : "Sign In"}
                      </span>
                    </Link>
                  </>
                )}
              </div>
              <div className="flex items-center gap-4 lg:gap-5">
                {!isLoading && user && <NotificationBell />}
                <Link href={"/wishlist"} className="relative" aria-label="Wishlist">
                  <HeartIcon />
                  <div className="w-6 h-6 border-2 border-white bg-red-500 absolute rounded-full flex items-center justify-center top-[-10px] right-[-10px]">
                    <span className="text-white font-medium text-sm">
                      {wishlist?.length}
                    </span>
                  </div>
                </Link>
                <Link href={"/cart"} className="relative" aria-label="Cart">
                  <CartIcon />
                  <div className="w-6 h-6 border-2 border-white bg-red-500 absolute rounded-full flex items-center justify-center top-[-10px] right-[-10px]">
                    <span className="text-white font-medium text-sm">
                      {itemCount}
                    </span>
                  </div>
                </Link>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default HeaderBottom;
