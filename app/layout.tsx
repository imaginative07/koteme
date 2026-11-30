import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Koteme — print quotations",
  description: "Quotation software for printing units",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
