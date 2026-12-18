"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import React, { useState } from "react";
import { Toaster } from "react-hot-toast";

const Providers = ({ children }: { children: React.ReactNode }) => {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={queryClient}>
      {children}
      {/* Shows the pages' toast messages (success, and errors such as a failed upload). */}
      <Toaster position="top-center" />
    </QueryClientProvider>
  );
};

export default Providers;
