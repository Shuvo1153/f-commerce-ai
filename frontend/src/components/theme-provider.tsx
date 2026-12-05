"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { usePathname } from "next/navigation";

type Theme = "light" | "dark";
type ThemeContextValue = { theme: Theme; toggleTheme: () => void };
type ThemeToggleProps = { placement?: "global" | "header" };

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>("light");

  useEffect(() => {
    setTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
  }, []);

  const toggleTheme = useCallback(() => {
    const nextTheme = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = nextTheme;
    setTheme(nextTheme);
    try {
      window.localStorage.setItem("fcommerce.theme", nextTheme);
    } catch (error) {
      console.error("Could not save the theme preference.", error);
    }
  }, [theme]);

  const value = useMemo(() => ({ theme, toggleTheme }), [theme, toggleTheme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function ThemeToggle({ placement = "global" }: ThemeToggleProps) {
  const context = useContext(ThemeContext);
  const pathname = usePathname();
  if (!context) throw new Error("ThemeToggle must be rendered inside ThemeProvider.");
  if (placement === "global" && pathname === "/") return null;

  const nextTheme = context.theme === "dark" ? "light" : "dark";
  const className = [
    "theme-toggle",
    placement === "header" ? "theme-toggle-header" : "",
    placement === "global" && pathname === "/business" ? "theme-toggle-business" : "",
  ].filter(Boolean).join(" ");
  return (
    <button
      className={className}
      type="button"
      onClick={context.toggleTheme}
      aria-label={`Switch to ${nextTheme} mode`}
      aria-pressed={context.theme === "dark"}
      title={`Switch to ${nextTheme} mode`}
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        {context.theme === "dark"
          ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" /></>
          : <path d="M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13Z" />}
      </svg>
      <span>{context.theme === "dark" ? "Light mode" : "Dark mode"}</span>
    </button>
  );
}
