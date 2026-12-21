import Header from "../shared/widgets/header";
import Footer from "../shared/widgets/footer";
import AssistantWidget from "../shared/widgets/assistant";
import "./global.css";

import { Poppins, Roboto } from "next/font/google";
import Providers from "./providers";

export const metadata = {
  title: "Ebuy",
  description: "Shop quality products from trusted sellers on Ebuy.",
};

const roboto = Roboto({
  subsets: ["latin"],
  weight: ["100", "300", "400", "500", "700", "900"],
  variable: "--font-roboto",
});

const poppins = Poppins({
  subsets: ["latin"],
  weight: ["100", "200", "300", "400", "500", "600", "700", "800", "900"],
  variable: "--font-poppins",
});

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body
        className={`${roboto.variable} ${poppins.variable} min-h-screen flex flex-col bg-[#f5f5f5]`}
      >
        <Providers>
          <Header />
          <main className="flex-1">{children}</main>
          <Footer />
          <AssistantWidget />
        </Providers>
      </body>
    </html>
  );
}
