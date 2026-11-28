import { redirect } from "next/navigation";

/** The seller centre starts at the dashboard, which sends visitors to login. */
const Home = () => redirect("/dashboard");

export default Home;
