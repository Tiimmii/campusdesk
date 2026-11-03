import type { Metadata } from "next";
import { Geist_Mono, Onest, Rethink_Sans } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/sonner";
import { ThemeProvider } from "@/components/theme-provider";
import { ThemedTopLoader } from "@/components/themed-top-loader";
import { AuthHashRedirect } from "@/features/auth/components/auth-hash-redirect";

const display = Rethink_Sans({
  subsets: ["latin"],
  weight: ["400", "800"],
  variable: "--font-display",
  display: "swap",
});

const body = Onest({
  subsets: ["latin"],
  weight: ["400", "600"],
  variable: "--font-body",
  display: "swap",
});

const figure = Geist_Mono({
  subsets: ["latin"],
  weight: ["500"],
  variable: "--font-figure",
  display: "swap",
});

function getMetadataBaseUrl() {
  const configuredUrl =
    process.env.NEXT_PUBLIC_APP_URL ??
    process.env.APP_URL ??
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined);

  if (configuredUrl) {
    try {
      const url = new URL(configuredUrl);
      if (url.protocol === "http:" || url.protocol === "https:") {
        return url.origin;
      }
    } catch {
      // Fall through to the local development default.
    }
  }

  return "http://localhost:3000";
}

export const metadata: Metadata = {
  metadataBase: new URL(getMetadataBaseUrl()),
  title: {
    default: "CampusDesk | School Operations Platform",
    template: "%s | CampusDesk",
  },
  description:
    "CampusDesk is a multi-school educational operations platform for records, admissions, finance, examinations, dashboards, permissions, and audit-ready school administration.",
  applicationName: "CampusDesk",
  keywords: [
    "CampusDesk",
    "school management system",
    "educational operations platform",
    "school records",
    "school admissions",
    "school finance",
    "computer based testing",
  ],
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title: "CampusDesk | School Operations Platform",
    description:
      "A multi-school educational operations platform for controlled school administration.",
    url: "/",
    siteName: "CampusDesk",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "CampusDesk | School Operations Platform",
    description:
      "A multi-school educational operations platform for controlled school administration.",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // suppressHydrationWarning is next-themes' own documented requirement:
    // the server cannot know the client's OS/localStorage theme preference
    // ahead of render, so without this the initial class-on-<html> mismatch
    // would otherwise log a false-positive hydration warning on every load.
    <html
      lang="en"
      suppressHydrationWarning
      className={`${display.variable} ${body.variable} ${figure.variable}`}
    >
      <body>
        <ThemeProvider>
          {/* Global top progress bar - shows immediately on any navigation
              (including the tenant/Platform access-check ones that stream in
              behind AccessCheckLoadingState) rather than each page needing
              its own skeleton to signal that something is happening. Color
              is theme-aware (ThemedTopLoader), not a static hex - code
              review fix (s12-1). */}
          <ThemedTopLoader />
          <AuthHashRedirect />
          {children}
          <Toaster position="top-right" richColors />
        </ThemeProvider>
      </body>
    </html>
  );
}
