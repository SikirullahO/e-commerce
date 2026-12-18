"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import React, { useState } from "react";
import { Toaster } from "react-hot-toast";
import CartSync from "../shared/components/cart-sync";

const Providers = ({ children }: { children: React.ReactNode }) => {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={queryClient}>
      <CartSync />
      {children}
      {/* Shows the pages' toast messages. */}
      <Toaster position="top-center" />
    </QueryClientProvider>
  );
};

export default Providers;
