import { redirect } from "next/navigation";

/** Old account address, kept so saved links still work. */
const AccountPage = () => redirect("/profile?tab=addresses");

export default AccountPage;
