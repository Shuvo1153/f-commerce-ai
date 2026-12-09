import type { Metadata } from "next";
import AdminDashboardShortcut from "../components/admin-dashboard-shortcut";
import { ThemeProvider, ThemeToggle } from "../components/theme-provider";
import "./globals.css";

const themeBootstrapScript = `try {
  if (localStorage.getItem("fcommerce.theme") === "dark") {
    document.documentElement.dataset.theme = "dark";
  }
} catch (error) {
  console.error("Could not load the theme preference.", error);
}`;

export const metadata: Metadata = {
  title: "F-Commerce | Discover your next favorite",
  description: "Shop thoughtfully chosen products from trusted sellers.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" data-scroll-behavior="smooth" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBootstrapScript }} />
      </head>
      <body>
        <ThemeProvider>
          {children}
          <AdminDashboardShortcut />
          <ThemeToggle />
        </ThemeProvider>
      </body>
    </html>
  );
}

