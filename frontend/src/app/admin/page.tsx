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
  category: { name: string } | null;
  seller: { businessName: string } | null;
};

type AdminData = { sections: FeaturedSection[]; products: AdminProduct[] };
type Session = { accessToken: string; user: { id: string } };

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
    const [featuredResponse, reviewResponse] = await Promise.all([
      fetch(`${apiUrl}/featured/admin`, { headers, cache: "no-store" }),
      fetch(`${apiUrl}/products/admin/review`, { headers, cache: "no-store" }),
    ]);
    if (!featuredResponse.ok) throw new Error(await responseError(featuredResponse));
    if (!reviewResponse.ok) throw new Error(await responseError(reviewResponse));
    const [result, products] = await Promise.all([
      featuredResponse.json() as Promise<AdminData>,
      reviewResponse.json() as Promise<ProductForReview[]>,
    ]);
    setData(result);
    setReviewProducts(products);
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
