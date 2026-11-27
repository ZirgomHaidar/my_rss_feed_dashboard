import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Universal RSS Dashboard",
  description:
    "Unified RSS feed reader and source manager for GitHub, YouTube, Hugging Face, websites, and Instagram.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
