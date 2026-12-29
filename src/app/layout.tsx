import type { Metadata } from "next";
import "@fontsource-variable/dm-sans/index.css";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "SpendGuard | Family budget", template: "%s | SpendGuard" },
  description:
    "Explore a sample household’s monthly budget and shared expenses.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
