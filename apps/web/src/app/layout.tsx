import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { ClerkProvider } from "@clerk/nextjs";
import { Providers } from "@/components/providers";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "LiveStudio AI — Build apps by talking to AI",
    template: "%s · LiveStudio AI",
  },
  description:
    "An AI-powered live coding workspace. Describe your app in natural language and watch a team of AI engineers build, preview, and deploy it in real time.",
  keywords: ["AI coding", "app builder", "AI IDE", "code generation"],
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0a0b" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  // Gracefully degrade when Clerk isn't configured (e.g. local preview with a
  // placeholder key). Mounting ClerkProvider with an unreachable frontend API
  // hangs the browser loading clerk-js; skip it so public pages still render.
  const pk = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ?? "";
  const clerkEnabled =
    process.env.NEXT_PUBLIC_CLERK_ENABLED !== "false" &&
    pk.length > 0 &&
    pk !== "pk_test_placeholder";

  const tree = (
    <html lang="en" suppressHydrationWarning>
      <body className={`${inter.variable} ${jetbrainsMono.variable} font-sans`}>
        <Providers>{children}</Providers>
      </body>
    </html>
  );

  return clerkEnabled ? <ClerkProvider>{tree}</ClerkProvider> : tree;
}
