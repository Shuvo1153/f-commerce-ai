"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatPrice } from "../../lib/product-catalog";

const apiUrl = "/api/v1";

type AdminProduct = {
  id: string;
  name: string;
  brand: string;
  status: string;
  stockQuantity: number;
  images: { imageUrl: string }[];
};

type FeaturedSection = {
  id: string;
  title: string;
  sortOrder: number;
  products: { id: string; product: AdminProduct }[];
};

type ProductForReview = {
  id: string;
  name: string;
  brand: string;
  description: string;
  price: string | number;
  discountPrice: string | number | null;
  stockQuantity: number;
  status: "PENDING" | "REJECTED";
  createdAt: string;
  images: { id: string; imageUrl: string; isPrimary: boolean; sortOrder: number }[];
  variants: { id: string; variantValue: string; stockQuantity: number }[];
  category: { name: string } | null;
  seller: { businessName: string } | null;
};

type AdminData = { sections: FeaturedSection[]; products: AdminProduct[] };
type Session = { accessToken: string; user: { id: string } };
type BirthdayCustomer = { id: string; name: string; email: string; dateOfBirth: string | null };
type BirthdayUsage = {
  id: string;
  birthdayYear: number;
  discountPercent: string | number;
  discountAmount: string | number;
  status: string;
  reservedAt: string;
  usedAt: string | null;
  customer: { name: string; email: string };
  order: { orderNumber: string };
};
type BirthdayAdminData = {
  settings: { enabled: boolean; percentage: string | number; minimumSubtotal: string | number };
  timeZone: string;
  currentDate: string;
  totalDiscountsGiven: number;
  totalDiscountAmount: string;
  upcomingBirthdays: (BirthdayCustomer & { dateOfBirth: string; daysUntil: number })[];
  usageHistory: BirthdayUsage[];
};

function moveItem<T>(items: T[], from: number, to: number) {
  const result = [...items];
  result.splice(to, 0, ...result.splice(from, 1));
  return result;
}

async function responseError(response: Response) {
  const result = await response.json() as { message?: string | string[] };
  return Array.isArray(result.message) ? result.message.join(" ") : result.message || "The request could not be completed.";
}

export default function AdminDashboardPage() {
  const router = useRouter();
  const [token, setToken] = useState("");
  const [data, setData] = useState<AdminData | null>(null);
  const [reviewProducts, setReviewProducts] = useState<ProductForReview[]>([]);
  const [birthdayData, setBirthdayData] = useState<BirthdayAdminData | null>(null);
  const [birthdayEnabled, setBirthdayEnabled] = useState(true);
  const [birthdayPercentage, setBirthdayPercentage] = useState("10");
  const [birthdayMinimumSubtotal, setBirthdayMinimumSubtotal] = useState("0");
  const [birthdayCustomerSearch, setBirthdayCustomerSearch] = useState("");
  const [birthdaySearchResults, setBirthdaySearchResults] = useState<BirthdayCustomer[]>([]);
  const [birthdayDateEdits, setBirthdayDateEdits] = useState<Record<string, string>>({});
  const [sectionTitle, setSectionTitle] = useState("");
  const [adminAccount, setAdminAccount] = useState({ name: "", email: "", password: "" });
  const [editedTitles, setEditedTitles] = useState<Record<string, string>>({});
  const [selectedProducts, setSelectedProducts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function loadAdminData(accessToken: string) {
    const headers = { Authorization: `Bearer ${accessToken}` };
    const [featuredResponse, reviewResponse, birthdayResponse] = await Promise.all([
      fetch(`${apiUrl}/featured/admin`, { headers, cache: "no-store" }),
      fetch(`${apiUrl}/products/admin/review`, { headers, cache: "no-store" }),
      fetch(`${apiUrl}/birthday-discounts/admin`, { headers, cache: "no-store" }),
    ]);
    if (!featuredResponse.ok) throw new Error(await responseError(featuredResponse));
    if (!reviewResponse.ok) throw new Error(await responseError(reviewResponse));
    if (!birthdayResponse.ok) throw new Error(await responseError(birthdayResponse));
    const [result, products, birthday] = await Promise.all([
      featuredResponse.json() as Promise<AdminData>,
      reviewResponse.json() as Promise<ProductForReview[]>,
      birthdayResponse.json() as Promise<BirthdayAdminData>,
    ]);
    setData(result);
    setReviewProducts(products);
    setBirthdayData(birthday);
    setBirthdayEnabled(birthday.settings.enabled);
    setBirthdayPercentage(String(birthday.settings.percentage));
    setBirthdayMinimumSubtotal(String(birthday.settings.minimumSubtotal));
    setEditedTitles(Object.fromEntries(result.sections.map((section) => [section.id, section.title])));
  }

  useEffect(() => {
    const stored = localStorage.getItem("fcommerce.session");
    if (!stored) {
      router.replace("/admin/login");
      setLoading(false);
      return;
    }
    let session: Session;
    try {
      session = JSON.parse(stored) as Session;
      if (!session.accessToken || !session.user?.id) throw new Error("Session is incomplete.");
    } catch {
      localStorage.removeItem("fcommerce.session");
      router.replace("/admin/login");
      setLoading(false);
      return;
    }
    setToken(session.accessToken);
    loadAdminData(session.accessToken)
      .catch((requestError: Error) => setError(requestError.message))
      .finally(() => setLoading(false));
  }, [router]);

  async function request(path: string, method: string, body?: unknown) {
    if (!token) throw new Error("Sign in with an admin account to manage featured sections.");
    const response = await fetch(`${apiUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error(await responseError(response));
  }

  async function finishMutation(
    label: string,
    operation: () => Promise<void>,
    successMessage = "Featured homepage updated.",
  ) {
    setSaving(label);
    setError("");
    setNotice("");
    try {
      await operation();
      await loadAdminData(token);
      setNotice(successMessage);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The update could not be saved.");
    } finally {
      setSaving("");
    }
  }

  async function createSection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = sectionTitle.trim();
    if (!title) return;
    await finishMutation("new-section", async () => {
      await request("/featured/admin/sections", "POST", { title });
      setSectionTitle("");
    });
  }

  async function createAdminAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await finishMutation("new-admin", async () => {
      await request("/auth/admins", "POST", adminAccount);
      setAdminAccount({ name: "", email: "", password: "" });
    }, "Admin account created. They can sign in at /admin/login.");
  }

  async function saveBirthdaySettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await finishMutation("birthday-settings", () => request("/birthday-discounts/admin/settings", "PATCH", {
      enabled: birthdayEnabled,
      percentage: Number(birthdayPercentage),
      minimumSubtotal: Number(birthdayMinimumSubtotal),
    }), "Birthday discount settings saved.");
  }

  async function searchBirthdayCustomers(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    try {
      const response = await fetch(`${apiUrl}/birthday-discounts/admin/customers?q=${encodeURIComponent(birthdayCustomerSearch)}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      if (!response.ok) throw new Error(await responseError(response));
      const customers = await response.json() as BirthdayCustomer[];
      setBirthdaySearchResults(customers);
      setBirthdayDateEdits(Object.fromEntries(customers.map((customer) => [customer.id, customer.dateOfBirth || ""])));
      if (customers.length === 0) setNotice("No matching customer accounts were found.");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not search customer accounts.");
    }
  }

  async function correctBirthdayDate(customer: BirthdayCustomer) {
    const dateOfBirth = birthdayDateEdits[customer.id];
    if (!dateOfBirth) return;
    await finishMutation(`birthday-customer-${customer.id}`, async () => {
      await request(`/birthday-discounts/admin/customers/${customer.id}/date-of-birth`, "PATCH", { dateOfBirth });
      setBirthdaySearchResults((current) => current.map((item) =>
        item.id === customer.id ? { ...item, dateOfBirth } : item));
    }, `Date of birth corrected for ${customer.name}.`);
  }

  function updateProductOrder(section: FeaturedSection, productIds: string[]) {
    void finishMutation(`products-${section.id}`, () =>
      request(`/featured/admin/sections/${section.id}/products`, "PUT", { productIds }));
  }

  function updateProductReview(product: ProductForReview, decision: "APPROVE" | "REJECT") {
    const message = decision === "APPROVE"
      ? `${product.name} approved. It can appear in New Arrivals when it has stock and an uploaded image.`
      : `${product.name} rejected.`;
    void finishMutation(`review-${product.id}`, () =>
      request(`/products/admin/${product.id}/review`, "PATCH", { decision }), message);
  }

  function moveProduct(section: FeaturedSection, index: number, direction: -1 | 1) {
    const productIds = section.products.map(({ product }) => product.id);
    const target = index + direction;
    if (target < 0 || target >= productIds.length) return;
    [productIds[index], productIds[target]] = [productIds[target], productIds[index]];
    updateProductOrder(section, productIds);
  }

  if (loading) return <main className="page-loading"><span className="spinner" />Loading homepage management…</main>;

  return (
    <main className="admin-page">
      <header className="admin-topbar">
        <Link className="shop-brand" href="/"><span className="brand-mark">f</span><span>fcommerce<span className="brand-dot">.</span></span></Link>
        <Link href="/">View storefront <span aria-hidden="true">↗</span></Link>
      </header>
      <div className="admin-content">
        <div className="admin-heading">
          <div><span className="section-kicker">STORE MANAGEMENT</span><h1>Homepage featured products</h1><p>Create homepage sections and curate the products shown in each carousel.</p></div>
          <span className="admin-access-badge">ADMIN</span>
        </div>
        {error && <div className="profile-alert" role="alert">{error} <Link href="/admin/login">Admin sign in</Link></div>}
        {notice && <p className="profile-success admin-notice" role="status">{notice}</p>}

        <section className="admin-panel">
          <div className="admin-panel-heading"><div><h2>Birthday special discount</h2><p>Manage the birthday offer, upcoming birthdays, and redemption history.</p></div></div>
          {birthdayData && (
            <>
              <div className="birthday-admin-metrics">
                <div><span>Total discounts given</span><strong>{birthdayData.totalDiscountsGiven}</strong></div>
                <div><span>Total discount amount</span><strong>{formatPrice(birthdayData.totalDiscountAmount)}</strong></div>
                <div><span>Birthday timezone</span><strong>{birthdayData.timeZone}</strong></div>
              </div>
              <form className="birthday-admin-settings" onSubmit={saveBirthdaySettings}>
                <label className="birthday-admin-toggle"><input type="checkbox" checked={birthdayEnabled} onChange={(event) => setBirthdayEnabled(event.target.checked)} /> Enable birthday discount</label>
                <label>Discount percentage<input type="number" min="0.01" max="100" step="0.01" value={birthdayPercentage} onChange={(event) => setBirthdayPercentage(event.target.value)} required /></label>
                <label>Minimum order subtotal<input type="number" min="0" max="10000000" step="0.01" value={birthdayMinimumSubtotal} onChange={(event) => setBirthdayMinimumSubtotal(event.target.value)} required /><small>Set to 0 for no minimum.</small></label>
                <p>Applies to active products at current selling prices, including sale prices. Delivery is excluded. Each customer can redeem once per birthday year; Feb 29 birthdays are observed on Feb 28 in non-leap years.</p>
                <button type="submit" className="profile-save" disabled={saving === "birthday-settings"}>{saving === "birthday-settings" ? "Saving…" : "Save birthday settings"}</button>
              </form>
              <div className="birthday-admin-columns">
                <div className="birthday-admin-list">
                  <h3>Upcoming birthdays · next 30 days</h3>
                  {birthdayData.upcomingBirthdays.length === 0 ? <p className="admin-empty-section">No upcoming birthdays in the next 30 days.</p> : (
                    <ul>{birthdayData.upcomingBirthdays.map((customer) => (
                      <li key={customer.id}><strong>{customer.name}</strong><span>{customer.email}</span><small>{customer.dateOfBirth} · {customer.daysUntil === 0 ? "Today" : `In ${customer.daysUntil} day${customer.daysUntil === 1 ? "" : "s"}`}</small></li>
                    ))}</ul>
                  )}
                </div>
                <div className="birthday-admin-list">
                  <h3>Recent discount records</h3>
                  {birthdayData.usageHistory.length === 0 ? <p className="admin-empty-section">No birthday discount records yet.</p> : (
                    <ul>{birthdayData.usageHistory.map((usage) => (
                      <li key={usage.id}><strong>{usage.customer.name} · {usage.order.orderNumber}</strong><span>{formatPrice(usage.discountAmount)} · {usage.discountPercent}% · {usage.status}</span><small>{usage.status === "USED" && usage.usedAt ? `Used ${new Date(usage.usedAt).toLocaleString()}` : `Reserved ${new Date(usage.reservedAt).toLocaleString()}`}</small></li>
                    ))}</ul>
                  )}
                </div>
              </div>
              <div className="birthday-admin-correction">
                <h3>Correct a customer’s date of birth</h3>
                <form className="birthday-customer-search" onSubmit={searchBirthdayCustomers}>
                  <input aria-label="Search customers by name or email" value={birthdayCustomerSearch} onChange={(event) => setBirthdayCustomerSearch(event.target.value)} minLength={2} placeholder="Search by name or email" required />
                  <button type="submit" className="business-stock-toggle">Search</button>
                </form>
                {birthdaySearchResults.length > 0 && <ul className="birthday-customer-results">{birthdaySearchResults.map((customer) => (
                  <li key={customer.id}>
                    <span><strong>{customer.name}</strong><small>{customer.email}</small></span>
                    <input type="date" aria-label={`Date of birth for ${customer.name}`} value={birthdayDateEdits[customer.id] ?? customer.dateOfBirth ?? ""} max={birthdayData.currentDate} onChange={(event) => setBirthdayDateEdits({ ...birthdayDateEdits, [customer.id]: event.target.value })} required />
                    <button type="button" className="business-stock-toggle" disabled={Boolean(saving) || !birthdayDateEdits[customer.id]} onClick={() => void correctBirthdayDate(customer)}>Save correction</button>
                  </li>
                ))}</ul>}
              </div>
            </>
          )}
        </section>

        <section className="admin-panel">
          <div className="admin-panel-heading">
            <div><h2>Review seller products</h2><p>Approve a listing to make it visible in the marketplace and New Arrivals.</p></div>
          </div>
          {reviewProducts.length === 0 ? (
            <p className="admin-empty-section">No products are waiting for review.</p>
          ) : (
            <ul className="admin-review-list">
              {reviewProducts.map((product) => (
                <li className="admin-review-card" key={product.id}>
                  {product.images[0]?.imageUrl
                    ? <img src={product.images[0].imageUrl} alt="" />
                    : <span className="business-product-placeholder">▦</span>}
                  <div className="admin-review-details">
                    <strong>{product.name}</strong>
                    <small>{product.category?.name || product.brand} · {product.seller?.businessName || "Marketplace seller"}</small>
                    <span>{formatPrice(product.discountPrice || product.price)} · {product.stockQuantity} in stock · {product.status === "PENDING" ? "Pending review" : "Previously rejected"}</span>
                    {product.variants.length > 0 && <small>Sizes: {product.variants.map((variant) => `${variant.variantValue} (${variant.stockQuantity})`).join(", ")}</small>}
                    <p>{product.description}</p>
                  </div>
                  <div className="admin-review-actions">
                    <button type="button" className="business-stock-toggle" disabled={Boolean(saving)} onClick={() => updateProductReview(product, "APPROVE")}>Approve</button>
                    <button type="button" className="business-stock-toggle admin-delete-button" disabled={Boolean(saving)} onClick={() => updateProductReview(product, "REJECT")}>Reject</button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="admin-panel">
          <div className="admin-panel-heading"><div><h2>Create an admin account</h2><p>Only current admins can create another administrator account.</p></div></div>
          <form className="admin-create-admin-form" onSubmit={createAdminAccount}>
            <label>Full name<input autoComplete="name" value={adminAccount.name} onChange={(event) => setAdminAccount({ ...adminAccount, name: event.target.value })} minLength={2} maxLength={100} required /></label>
            <label>Email address<input autoComplete="email" type="email" value={adminAccount.email} onChange={(event) => setAdminAccount({ ...adminAccount, email: event.target.value })} maxLength={254} required /></label>
            <label>Password<input autoComplete="new-password" type="password" value={adminAccount.password} onChange={(event) => setAdminAccount({ ...adminAccount, password: event.target.value })} minLength={12} maxLength={128} required /><small>Use at least 12 characters.</small></label>
            <button type="submit" className="profile-save" disabled={saving === "new-admin"}>{saving === "new-admin" ? "Creating…" : "Create admin"}</button>
          </form>
        </section>

        <section className="admin-panel">
          <div className="admin-panel-heading"><div><h2>Create a slider section</h2><p>Each section appears on the homepage in the order shown below.</p></div></div>
          <form className="admin-create-section" onSubmit={createSection}>
            <label htmlFor="featured-section-title">Section title</label>
            <input id="featured-section-title" value={sectionTitle} onChange={(event) => setSectionTitle(event.target.value)} maxLength={100} placeholder="For example, Fresh arrivals" required />
            <button type="submit" className="profile-save" disabled={saving === "new-section"}>{saving === "new-section" ? "Creating…" : "Add section"}</button>
          </form>
        </section>

        {!data || data.sections.length === 0 ? (
          <section className="admin-panel admin-empty">No homepage sections yet. Create one above to get started.</section>
        ) : data.sections.map((section, sectionIndex) => {
          const currentProductIds = section.products.map(({ product }) => product.id);
          const availableProducts = data.products.filter((product) => !currentProductIds.includes(product.id));
          const selectedProductId = selectedProducts[section.id] || "";
          return (
            <section className="admin-panel admin-featured-section" key={section.id}>
              <div className="admin-section-heading">
                <div>
                  <span className="section-kicker">HOMEPAGE SECTION {sectionIndex + 1}</span>
                  <div className="admin-section-title-edit">
                    <input
                      aria-label={`Section ${sectionIndex + 1} title`}
                      value={editedTitles[section.id] ?? section.title}
                      maxLength={100}
                      onChange={(event) => setEditedTitles({ ...editedTitles, [section.id]: event.target.value })}
                    />
                    <button
                      type="button"
                      className="business-stock-toggle"
                      disabled={saving === `rename-${section.id}` || (editedTitles[section.id] ?? section.title).trim() === section.title}
                      onClick={() => finishMutation(`rename-${section.id}`, () =>
                        request(`/featured/admin/sections/${section.id}`, "PATCH", { title: editedTitles[section.id] }))}
                    >Save title</button>
                  </div>
                  <p>{section.products.length} featured product{section.products.length === 1 ? "" : "s"}</p>
                </div>
                <div className="admin-section-actions">
                  <button type="button" className="business-stock-toggle" disabled={sectionIndex === 0 || Boolean(saving)} onClick={() => finishMutation("section-order", () => request("/featured/admin/sections/order", "PUT", { sectionIds: moveItem(data.sections.map(({ id }) => id), sectionIndex, sectionIndex - 1) }))}>Move up</button>
                  <button type="button" className="business-stock-toggle" disabled={sectionIndex === data.sections.length - 1 || Boolean(saving)} onClick={() => finishMutation("section-order", () => request("/featured/admin/sections/order", "PUT", { sectionIds: moveItem(data.sections.map(({ id }) => id), sectionIndex, sectionIndex + 1) }))}>Move down</button>
                  <button type="button" className="business-stock-toggle admin-delete-button" disabled={Boolean(saving)} onClick={() => {
                    if (window.confirm(`Delete the "${section.title}" homepage section?`)) {
                      void finishMutation(`delete-${section.id}`, () => request(`/featured/admin/sections/${section.id}`, "DELETE"));
                    }
                  }}>Delete section</button>
                </div>
              </div>
              <form className="admin-add-product" onSubmit={(event) => {
                event.preventDefault();
                if (!selectedProductId) return;
                updateProductOrder(section, [...currentProductIds, selectedProductId]);
                setSelectedProducts({ ...selectedProducts, [section.id]: "" });
              }}>
                <label htmlFor={`featured-product-${section.id}`}>Add an active, in-stock product</label>
                <select id={`featured-product-${section.id}`} value={selectedProductId} onChange={(event) => setSelectedProducts({ ...selectedProducts, [section.id]: event.target.value })}>
                  <option value="">Choose a product</option>
                  {availableProducts.map((product) => <option value={product.id} key={product.id}>{product.name} · {product.brand}</option>)}
                </select>
                <button type="submit" className="profile-save" disabled={!selectedProductId || Boolean(saving)}>Add product</button>
              </form>
              {section.products.length === 0 ? <p className="admin-empty-section">No products in this section yet.</p> : (
                <ol className="admin-featured-list">
                  {section.products.map(({ product }, index) => (
                    <li key={product.id}>
                      {product.images[0]?.imageUrl
                        ? <img src={product.images[0].imageUrl} alt="" />
                        : <span className="business-product-placeholder">▦</span>}
                      <span className="admin-featured-product-name"><strong>{product.name}</strong><small>{product.brand} · {product.images.length} image{product.images.length === 1 ? "" : "s"}</small></span>
                      <span className={product.status === "ACTIVE" && product.stockQuantity > 0 ? "admin-product-live" : "admin-product-paused"}>
                        {product.status === "ACTIVE" && product.stockQuantity > 0 ? "Live on homepage" : "Hidden until available"}
                      </span>
                      <div className="admin-product-actions">
                        <button type="button" className="business-stock-toggle" disabled={index === 0 || Boolean(saving)} onClick={() => moveProduct(section, index, -1)} aria-label={`Move ${product.name} up`}>↑</button>
                        <button type="button" className="business-stock-toggle" disabled={index === section.products.length - 1 || Boolean(saving)} onClick={() => moveProduct(section, index, 1)} aria-label={`Move ${product.name} down`}>↓</button>
                        <button type="button" className="business-stock-toggle admin-delete-button" disabled={Boolean(saving)} onClick={() => updateProductOrder(section, currentProductIds.filter((id) => id !== product.id))}>Remove</button>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          );
        })}
      </div>
    </main>
  );
}
