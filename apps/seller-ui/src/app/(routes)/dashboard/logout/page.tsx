"use client";

import { useRouter } from "next/navigation";
import React, { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import axios from "axios";

/** Ends the seller session (clears its cookies on the server) and returns to login. */
const LogoutPage = () => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [failed, setFailed] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    axios
      .post(
        `${process.env.NEXT_PUBLIC_SERVER_URI}/api/logout-seller`,
        {},
        { withCredentials: true },
      )
      .then(() => {
        queryClient.clear();
        router.replace("/login");
      })
      .catch(() => setFailed(true));
  }, [queryClient, router]);

  return (
    <div className="p-8 text-white" role="status">
      {failed
        ? "We could not sign you out. Please try again."
        : "Signing you out..."}
    </div>
  );
};

export default LogoutPage;
