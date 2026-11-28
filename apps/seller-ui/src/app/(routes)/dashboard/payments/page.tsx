import React from "react";
import ConnectBank from "apps/seller-ui/src/shared/modules/auth/connect-bank";

const PaymentsPage = () => (
  <div className="w-full p-8">
    <h1 className="text-2xl font-semibold text-white">Payments</h1>
    <p className="mt-1 text-sm text-gray-400">
      The bank account your share of each order is paid into.
    </p>
    <div className="mt-6 max-w-[480px] rounded-lg bg-white p-8 shadow">
      <ConnectBank onboarding={false} />
    </div>
  </div>
);

export default PaymentsPage;
