import "./global.css";
import Providers from "./provider";

export const metadata = {
  title: "Ebuy Admin",
  description: "Run the Ebuy marketplace.",
  // The admin app should never appear in search results.
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 font-sans text-slate-900 antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
