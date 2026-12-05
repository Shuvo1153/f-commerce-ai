"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

function hasAdminSession() {
  try {
    const session: unknown = JSON.parse(localStorage.getItem("fcommerce.session") || "null");
    if (typeof session !== "object" || session === null || !("accessToken" in session) || !("user" in session)) {
      return false;
    }
    const user = session.user;
    return typeof session.accessToken === "string" &&
      typeof user === "object" && user !== null &&
      "role" in user && user.role === "ADMIN";
  } catch {
    return false;
  }
}

export default function AdminDashboardShortcut() {
  const pathname = usePathname();
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    setIsAdmin(hasAdminSession());
    const syncSession = () => setIsAdmin(hasAdminSession());
    window.addEventListener("storage", syncSession);
    return () => window.removeEventListener("storage", syncSession);
  }, [pathname]);

  if (!isAdmin || pathname === "/admin" || pathname.startsWith("/admin/")) return null;

  return (
    <Link className="admin-dashboard-shortcut" href="/admin">
      Admin dashboard <span aria-hidden="true">↗</span>
    </Link>
  );
}
