import { redirect } from "next/navigation";

/** The admin app starts at the dashboard, which sends visitors to sign in. */
const Home = () => redirect("/dashboard");

export default Home;
