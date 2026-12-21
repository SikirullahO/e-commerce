import "./global.css";
import Providers from "./provider";
import { Poppins } from "next/font/google";

export const metadata = {
  title: "Ebuy Admin",
  description: "Run the Ebuy marketplace.",
  // The admin app should never appear in search results.
  robots: { index: false, follow: false },
};

const poppins = Poppins({
  variable: "--font-poppins",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      {/* Same dark back-office look as the seller dashboard. */}
      <body className={`min-h-screen bg-black font-sans text-white antialiased ${poppins.variable}`}>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
