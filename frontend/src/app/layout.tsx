import type { Metadata } from "next";
import AdminDashboardShortcut from "../components/admin-dashboard-shortcut";
import "./globals.css";

export const metadata: Metadata = {
  title: "F-Commerce | Discover your next favorite",
  description: "Shop thoughtfully chosen products from trusted sellers.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        {children}
        <AdminDashboardShortcut />
      </body>
    </html>
  );
}

