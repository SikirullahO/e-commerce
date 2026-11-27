"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import React, { useEffect } from "react";
import { Loader2 } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { fetchOrders } from "apps/user-ui/src/api/commerce";
import useUser from "apps/user-ui/src/hooks/useUser";
import { formatMoney } from "apps/user-ui/src/utils/money";
import {
  formatOrderDate,
  ORDER_STATUS_TEXT,
} from "apps/user-ui/src/shared/modules/orders/order-status";

const OrdersPage = () => {
  const router = useRouter();
  const { user, isLoading: userLoading } = useUser();

  useEffect(() => {
    if (!userLoading && !user) router.replace("/login");
  }, [user, userLoading, router]);

  const orders = useQuery({
    queryKey: ["orders"],
    queryFn: () => fetchOrders(1),
    enabled: Boolean(user),
  });

  return (
    <div className="w-full bg-white">
      <div className="md:w-[80%] w-[95%] mx-auto min-h-screen py-10">
        <h1 className="text-3xl font-medium mb-6">My orders</h1>

        {orders.isLoading || userLoading ? (
          <Loader2 className="animate-spin" aria-label="Loading orders" />
        ) : orders.isError ? (
          <p role="alert" className="text-red-600">
            Your orders could not be loaded. Please refresh the page.
          </p>
        ) : orders.data?.length === 0 ? (
          <p className="text-gray-600">
            You have not placed any orders yet.{" "}
            <Link href="/" className="text-blue-600 underline">
              Start shopping
            </Link>
          </p>
        ) : (
          <ul className="space-y-3">
            {orders.data?.map((order) => (
              <li key={order.id}>
                <Link
                  href={`/orders/${order.id}`}
                  className="flex flex-wrap justify-between gap-2 p-4 border rounded hover:border-blue-600"
                >
                  <span>
                    <span className="font-medium">{order.orderNumber}</span>
                    <span className="block text-sm text-gray-500">
                      {formatOrderDate(order.createdAt)}
                    </span>
                  </span>
                  <span className="text-right">
                    <span className="block font-medium">
                      {formatMoney(order.total, order.currency)}
                    </span>
                    <span className="text-sm">
                      {ORDER_STATUS_TEXT[order.status]}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};

export default OrdersPage;
