import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Announcer } from "@/components/announcer";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Dots Pay · Meme Drops",
  description: "Send a Solana token with a meme. The recipient can keep some and pass the rest to a friend.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {children}
        <Announcer />
      </body>
    </html>
  );
}
