import type { Metadata } from "next";
import { Suspense } from "react";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { Providers } from "@/components/providers";
import { Header } from "@/components/layout/Header";
import { Footer } from "@/components/layout/Footer";
import { NavigationProgress } from "@/components/layout/NavigationProgress";

const inter = Inter({
  variable: "--font-sans",
  subsets: ["latin"],
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
});

const siteUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: 'WoW Market Tracker - Professional Auction House Price Tracker',
    template: '%s | WoW Market Tracker',
  },
  description:
    'Real-time World of Warcraft auction house price tracking with professional charts and analytics. Track prices, set alerts, and optimize your gold making.',
  keywords: [
    'World of Warcraft',
    'Auction House',
    'Price Tracker',
    'WoW Economy',
    'Gold Making',
    'WoW gold prices',
    'Auction house tracker',
  ],
  authors: [{ name: 'WoW Market Tracker' }],
  creator: 'WoW Market Tracker',
  publisher: 'WoW Market Tracker',
  applicationName: 'WoW Market Tracker',
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
  alternates: {
    canonical: '/',
  },
  openGraph: {
    type: 'website',
    locale: 'en_US',
    url: siteUrl,
    siteName: 'WoW Market Tracker',
    title: 'WoW Market Tracker - Professional Auction House Price Tracker',
    description:
      'Real-time World of Warcraft auction house price tracking with professional charts and analytics.',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'WoW Market Tracker - Professional Auction House Price Tracker',
    description:
      'Real-time World of Warcraft auction house price tracking with professional charts and analytics.',
  },
  formatDetection: {
    telephone: false,
  },
};

/** The structured data for the site, rendered as a JSON-LD script. */
const organizationJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: 'WoW Market Tracker',
  url: siteUrl,
  description:
    'Professional real-time auction house price tracker for World of Warcraft.',
  potentialAction: {
    '@type': 'SearchAction',
    target: {
      '@type': 'EntryPoint',
      urlTemplate: `${siteUrl}/items?search={search_term_string}`,
    },
    'query-input': 'required name=search_term_string',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body
        className={`${inter.variable} ${jetbrainsMono.variable} font-sans antialiased bg-background text-text-primary`}
      >
        {/* Inside <Providers> on purpose: NavigationProgress reads
            `useIsFetching()`, which throws without a QueryClientProvider. When
            it sat above Providers it always fell back to 0 in-flight queries,
            so the bar finished on its own timer right after the route
            committed — appearing *after* the load instead of during it. */}
        <Providers>
          <script
            type="application/ld+json"
            // The payload is a static, developer-authored object — there is no
            // user input in it, so it cannot carry an injection.
            dangerouslySetInnerHTML={{ __html: JSON.stringify(organizationJsonLd) }}
          />
          {/* Suspense is still required: `useSearchParams` opts the subtree out
              of static prerendering without a boundary. */}
          <Suspense fallback={null}>
            <NavigationProgress />
          </Suspense>
          {/* The skip link lets a keyboard user jump straight past the header
              and its search box into the page content. */}
          <a
            href="#main-content"
            className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[200] focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground"
          >
            Skip to content
          </a>
          <div className="flex min-h-screen flex-col">
            <Header />
            <main id="main-content" className="flex-1" tabIndex={-1}>
              {children}
            </main>
            <Footer />
          </div>
        </Providers>
      </body>
    </html>
  );
}
