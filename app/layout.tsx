import type { Metadata, Viewport } from "next";
import { Inter, Inter_Tight, IBM_Plex_Mono } from "next/font/google";
import "./globals.css";
import Nav from "@/components/Nav";

const body = Inter({ subsets: ["latin"], variable: "--font-body" });
const display = Inter_Tight({ subsets: ["latin"], weight: ["600"], variable: "--font-display" });
const mono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-mono" });

export const metadata: Metadata = {
  title: "Jobdeck",
  description: "Deadline radar and application deck",
};

export const viewport: Viewport = {
  themeColor: "#101420",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${body.variable} ${display.variable} ${mono.variable}`}>
      <body className="bg-ink text-bone min-h-dvh">
        <main className="mx-auto w-full max-w-[560px] px-5 pb-28 pt-6">{children}</main>
        <Nav />
      </body>
    </html>
  );
}
