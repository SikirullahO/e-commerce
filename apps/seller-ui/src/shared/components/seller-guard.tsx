"use client";

import { useRouter } from "next/navigation";
import React, { useEffect } from "react";
import { Loader2 } from "lucide-react";
import useSeller from "apps/seller-ui/src/hooks/useSeller";

/** Renders the dashboard only for a signed-in seller; others go to login. */
const SellerGuard = ({ children }: { children: React.ReactNode }) => {
  const router = useRouter();
  const { seller, isLoading, isError } = useSeller();
  const signedOut = !isLoading && !isError && !seller;

  useEffect(() => {
    if (signedOut) router.replace("/login");
  }, [signedOut, router]);

  if (isError) {
    return (
      <p role="alert" className="p-8 text-red-400">
        We could not check your session. Please refresh the page.
      </p>
    );
  }
  if (!seller) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-black text-white">
        <Loader2 className="animate-spin" aria-label="Loading your dashboard" />
      </div>
    );
  }
  return <>{children}</>;
};

export default SellerGuard;
