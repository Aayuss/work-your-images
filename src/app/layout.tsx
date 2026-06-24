import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "work your image",
  description: "A local, all-in-one browser image toolbox.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
