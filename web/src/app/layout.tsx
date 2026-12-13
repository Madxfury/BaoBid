import "@fontsource-variable/archivo/wdth.css";
import "./globals.css";
import type { Metadata, Viewport } from "next";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { Providers } from "./providers";

export const metadata: Metadata = {
  metadataBase: new URL("https://baobid.vercel.app"),
  title: {
    default: "BaoBid: anonymous bidding with hardware-wallet TAGs",
    template: "%s | BaoBid",
  },
  description:
    "Bid without giving your name. Each BaoBid TAG signs its bids with a key its Dabao chip made itself, and pays for the lot it won on Ethereum Sepolia with one press.",
  applicationName: "BaoBid",
  authors: [{ name: "Sanskar Parab", url: "https://www.sanskarparab.me/" }],
  openGraph: { type: "website", siteName: "BaoBid" },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#eef1f6" },
    { media: "(prefers-color-scheme: dark)", color: "#0e1226" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col">
        <a
          href="#main"
          className="sr-only z-50 rounded-md bg-ink px-3 py-2 text-wall focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
        >
          Skip to content
        </a>
        <Providers>
          <SiteHeader />
          <main id="main" className="relative isolate flex-1 pb-24">
            {children}
          </main>
          <SiteFooter />
        </Providers>
      </body>
    </html>
  );
}
