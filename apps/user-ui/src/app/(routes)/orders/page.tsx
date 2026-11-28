import { redirect } from "next/navigation";

/** The order list lives on the profile page; kept so saved links still work. */
const OrdersPage = () => redirect("/profile?tab=orders");

export default OrdersPage;
