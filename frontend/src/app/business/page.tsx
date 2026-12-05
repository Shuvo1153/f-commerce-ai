"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { sizesForSystem, sizeSystemForValue, sortClothingSizes } from "../../lib/product-sizes";
import type { ClothingSizeSystem } from "../../lib/product-sizes";

const apiUrl = "/api/v1";
type View = "overview" | "products" | "orders";

type Session = {
  accessToken: string;
  user: { id: string; name: string; email: string };
};

const sizedCategorySlugs = new Set(["mens-collection", "dresses"]);

type Category = { id: string; name: string; slug: string };
type Product = {
  id: string;
  name: string;
  brand: string;
  description: string;
  price: string;
  discountPrice: string | null;
  stockQuantity: number;
  status: string;
  category: { name: string; slug: string };
  images: { imageUrl: string; isPrimary: boolean }[];
  variants: { id: string; variantName: string; variantValue: string; stockQuantity: number }[];
};
type BusinessOrder = {
  id: string;
  status: string;
  subtotal: string;
  createdAt: string;
  order: {
    orderNumber: string;
    paymentStatus: string;
    payments: { paymentMethod: string }[];
    shippingAddressSnapshot: {
      fullName: string;
      phone: string;
      addressLine: string;
      city: string;
      postalCode: string;
      country: string;
    };
  };
  items: {
    productNameSnapshot: string;
    quantity: number;
    unitPrice: string;
    subtotal: string;
    variant: { variantName: string; variantValue: string } | null;
  }[];
};
type Dashboard = {
  seller: { businessName: string; businessEmail: string; businessPhone: string; verificationStatus: string };
  products: Product[];
  categories: Category[];
  orders: BusinessOrder[];
  metrics: {
    totalSales: string;
    totalOrders: number;
    pendingOrders: number;
    activeProducts: number;
    currentMonthSales: string;
    growthPercent: number | null;
    monthlySales: { month: string; total: string }[];
  };
};
type ProductForm = {
  name: string;
  brand: string;
  description: string;
  categoryId: string;
  price: string;
  discountPrice: string;
  stockQuantity: string;
  sizeSystem: ClothingSizeSystem;
};

const emptyProduct: ProductForm = {
  name: "",
  brand: "",
  description: "",
  categoryId: "",
  price: "",
  discountPrice: "",
  stockQuantity: "0",
  sizeSystem: "LETTER",
};

function formatPrice(value: string | number) {
  return `৳${Number(value).toLocaleString("en-BD", { maximumFractionDigits: 2 })}`;
}

function formatDate(value: string) {
  return new Date(value).toLocaleDateString("en-BD", { day: "numeric", month: "short", year: "numeric" });
}

async function errorMessage(response: Response) {
  const data = await response.json() as { message?: string | string[] };
  return Array.isArray(data.message) ? data.message.join(" ") : data.message || "Something went wrong. Please try again.";
}

async function fetchDashboard(accessToken: string): Promise<Dashboard> {
  const response = await fetch(`${apiUrl}/seller/dashboard`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) throw new Error(await errorMessage(response));
  return response.json() as Promise<Dashboard>;
}

export default function BusinessDashboardPage() {
  const router = useRouter();
  const [session, setSession] = useState<Session | null>(null);
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [view, setView] = useState<View>("overview");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [savingProduct, setSavingProduct] = useState(false);
  const [confirmingOrderId, setConfirmingOrderId] = useState("");
  const [updatingProductId, setUpdatingProductId] = useState("");
  const [productMessage, setProductMessage] = useState("");
  const [productForm, setProductForm] = useState<ProductForm>(emptyProduct);
  const [selectedSizes, setSelectedSizes] = useState<string[]>([]);
  const [sizeStocks, setSizeStocks] = useState<Record<string, string>>({});
  const [productImages, setProductImages] = useState<File[]>([]);
  const [productImagePreviews, setProductImagePreviews] = useState<string[]>([]);
  const [uploadingImageProductId, setUploadingImageProductId] = useState("");
  const selectedCategory = dashboard?.categories.find((category) => category.id === productForm.categoryId);
  const hasSizeInventory = Boolean(selectedCategory && sizedCategorySlugs.has(selectedCategory.slug));
  const selectedSizeTotal = selectedSizes.reduce((total, size) => {
    const quantity = sizeStocks[size] ?? "0";
    return total + (/^\d+$/.test(quantity) ? Number(quantity) : 0);
  }, 0);

  useEffect(() => {
    const stored = localStorage.getItem("fcommerce.session");
    if (!stored) {
      router.replace("/login");
      return;
    }

    let currentSession: Session;
    try {
      currentSession = JSON.parse(stored) as Session;
      if (!currentSession.accessToken || !currentSession.user?.id) throw new Error("Invalid session.");
      setSession(currentSession);
    } catch {
      localStorage.removeItem("fcommerce.session");
      router.replace("/login");
      return;
    }

    fetchDashboard(currentSession.accessToken)
      .then(setDashboard)
      .catch((requestError: Error) => {
        if (requestError.message.includes("business profile")) {
          router.replace("/profile");
          return;
        }
        setError(requestError.message);
      })
      .finally(() => setLoading(false));
  }, [router]);

  useEffect(() => {
    const previewUrls = productImages.map((image) => URL.createObjectURL(image));
    setProductImagePreviews(previewUrls);
    return () => previewUrls.forEach((url) => URL.revokeObjectURL(url));
  }, [productImages]);

  async function reloadDashboard() {
    if (!session) return;
    setDashboard(await fetchDashboard(session.accessToken));
  }

  async function createProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session) return;
    if (hasSizeInventory && selectedSizes.length === 0) {
      setError("Select at least one size for this collection product.");
      return;
    }
    if (hasSizeInventory && selectedSizes.some((size) => !/^\d+$/.test(sizeStocks[size] ?? "0"))) {
      setError("Enter a non-negative whole number for each selected size.");
      return;
    }
    if (selectedSizeTotal > 2147483647) {
      setError("The total product stock is outside the supported range.");
      return;
    }
    setSavingProduct(true);
    setProductMessage("");
    setError("");
    try {
      const formData = new FormData();
      Object.entries(productForm).forEach(([key, value]) => formData.append(key, value));
      formData.append("sizeInventory", JSON.stringify(hasSizeInventory
        ? selectedSizes.map((size) => ({ size, stockQuantity: sizeStocks[size] || "0" }))
        : []));
      productImages.forEach((image) => formData.append("images", image));
      const response = await fetch(`${apiUrl}/seller/products`, {
        method: "POST",
        headers: { Authorization: `Bearer ${session.accessToken}` },
        body: formData,
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      await reloadDashboard();
      const stockQuantity = hasSizeInventory ? selectedSizeTotal : Number(productForm.stockQuantity);
      setProductForm(emptyProduct);
      setSelectedSizes([]);
      setSizeStocks({});
      setProductImages([]);
      setProductMessage(stockQuantity > 0
        ? `Product submitted for admin review with ${stockQuantity} units available.`
        : "Product submitted for admin review. It will be available to customers after approval and once it is in stock.");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not publish the product.");
    } finally {
      setSavingProduct(false);
    }
  }

  async function confirmOrder(orderId: string) {
    if (!session) return;
    setConfirmingOrderId(orderId);
    setError("");
    try {
      const response = await fetch(`${apiUrl}/seller/orders/${orderId}/confirm`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${session.accessToken}` },
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      await reloadDashboard();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not confirm the order.");
    } finally {
      setConfirmingOrderId("");
    }
  }

  async function updateProductAvailability(productId: string, inStock: boolean) {
    if (!session) return;
    setUpdatingProductId(productId);
    setError("");
    try {
      const response = await fetch(`${apiUrl}/seller/products/${productId}/availability`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ inStock }),
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      await reloadDashboard();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not update product availability.");
    } finally {
      setUpdatingProductId("");
    }
  }

  async function updateProductStock(productId: string, stockQuantity: number) {
    if (!session) return;
    setUpdatingProductId(productId);
    setError("");
    try {
      const response = await fetch(`${apiUrl}/seller/products/${productId}/stock`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ stockQuantity }),
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      await reloadDashboard();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not update product stock.");
    } finally {
      setUpdatingProductId("");
    }
  }

  async function updateProductVariantStock(productId: string, variantId: string, stockQuantity: number) {
    if (!session) return;
    setUpdatingProductId(productId);
    setError("");
    try {
      const response = await fetch(`${apiUrl}/seller/products/${productId}/variants/${variantId}/stock`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ stockQuantity }),
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      await reloadDashboard();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not update size stock.");
    } finally {
      setUpdatingProductId("");
    }
  }

  async function addProductSizes(
    productId: string,
    sizeSystem: ClothingSizeSystem,
    sizes: { size: string; stockQuantity: number }[],
  ) {
    if (!session) return false;
    setUpdatingProductId(productId);
    setError("");
    try {
      const response = await fetch(`${apiUrl}/seller/products/${productId}/sizes`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ sizeSystem, sizes }),
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      await reloadDashboard();
      setProductMessage("Sizes added and total stock recalculated.");
      return true;
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not add product sizes.");
      return false;
    } finally {
      setUpdatingProductId("");
    }
  }

  async function updateProductPricing(productId: string, price: string, discountPrice: string) {
    if (!session) return;
    setUpdatingProductId(productId);
    setError("");
    try {
      const response = await fetch(`${apiUrl}/seller/products/${productId}/price`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ price, discountPrice }),
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      await reloadDashboard();
      setProductMessage("Product price updated.");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not update product pricing.");
    } finally {
      setUpdatingProductId("");
    }
  }

  async function removeProduct(product: Product) {
    if (!session || !window.confirm(
      `Remove "${product.name}" from your listings? It will be hidden from customers and removed from this dashboard. Existing order history will be kept.`,
    )) return;
    setUpdatingProductId(product.id);
    setError("");
    try {
      const response = await fetch(`${apiUrl}/seller/products/${product.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${session.accessToken}` },
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      await reloadDashboard();
      setProductMessage("Product removed from your listings.");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not remove the product.");
    } finally {
      setUpdatingProductId("");
    }
  }

  async function uploadProductImages(productId: string, images: File[]) {
    if (!session || images.length === 0) return;
    if (images.length > 8 || images.some((image) => image.size > 5 * 1024 * 1024)) {
      setError("Choose up to 8 images, each 5 MB or smaller.");
      return;
    }
    setUploadingImageProductId(productId);
    setError("");
    try {
      const formData = new FormData();
      images.forEach((image) => formData.append("images", image));
      const response = await fetch(`${apiUrl}/seller/products/${productId}/images`, {
        method: "POST",
        headers: { Authorization: `Bearer ${session.accessToken}` },
        body: formData,
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      await reloadDashboard();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not upload product images.");
    } finally {
      setUploadingImageProductId("");
    }
  }

  function signOut() {
    localStorage.removeItem("fcommerce.session");
    router.replace("/login");
  }

  if (loading || !dashboard) {
    return <main className="page-loading">{error ? error : <><span className="spinner" />Loading your business dashboard…</>}</main>;
  }

  const maxMonthlySales = Math.max(...dashboard.metrics.monthlySales.map((item) => Number(item.total)), 1);
  const growth = dashboard.metrics.growthPercent;

  return (
    <main className="business-page">
      <aside className="business-sidebar">
        <a className="shop-brand business-brand" href="/"><span className="brand-mark">f</span><span>fcommerce<span className="brand-dot">.</span></span></a>
        <div className="business-sidebar-label">SELLER WORKSPACE</div>
        <div className="business-sidebar-name">{dashboard.seller.businessName}</div>
        <nav className="business-nav" aria-label="Business dashboard">
          <button className={view === "overview" ? "business-nav-active" : ""} onClick={() => setView("overview")}><span>⌂</span> Overview</button>
          <button className={view === "products" ? "business-nav-active" : ""} onClick={() => setView("products")}><span>▦</span> Products <i>{dashboard.products.length}</i></button>
          <button className={view === "orders" ? "business-nav-active" : ""} onClick={() => setView("orders")}><span>▤</span> Orders {dashboard.metrics.pendingOrders > 0 && <i>{dashboard.metrics.pendingOrders}</i>}</button>
        </nav>
        <div className="business-sidebar-footer">
          <a href="/">← View storefront</a>
          <a href="/profile">Personal profile</a>
          <button onClick={signOut}>Sign out</button>
        </div>
      </aside>

      <section className="business-main">
        <header className="business-topbar">
          <span>Business dashboard</span>
          <div className="business-topbar-actions"><a href="/profile">Personal profile</a><a href="/">Visit store <span aria-hidden="true">↗</span></a></div>
        </header>
        <div className="business-content">
          <div className="business-heading">
            <div><span className="section-kicker">SELLER OVERVIEW</span><h1>{view === "overview" ? "Good business starts here." : view === "products" ? "Your products" : "Order management"}</h1><p>{dashboard.seller.businessName} · Your sales and store activity in one place.</p></div>
            <span className="seller-live-status"><i /> Store active</span>
          </div>
          {error && <div className="profile-alert" role="alert">{error}</div>}
          {productMessage && <p className="profile-success business-product-message">{productMessage}</p>}

          {view === "overview" && (
            <>
              <div className="business-metrics">
                <article className="business-metric"><span>Total sales</span><strong>{formatPrice(dashboard.metrics.totalSales)}</strong><small>From {dashboard.metrics.totalOrders} orders</small></article>
                <article className="business-metric"><span>This month</span><strong>{formatPrice(dashboard.metrics.currentMonthSales)}</strong><small>Current month sales</small></article>
                <article className="business-metric"><span>Monthly growth</span><strong className={growth !== null && growth < 0 ? "growth-negative" : "growth-positive"}>{growth === null ? "New sales" : `${growth > 0 ? "+" : ""}${growth}%`}</strong><small>Compared with last month</small></article>
                <article className="business-metric"><span>To confirm</span><strong>{dashboard.metrics.pendingOrders}</strong><small>Customer orders waiting</small></article>
              </div>

              <section className="business-panel">
                <div className="business-panel-heading"><div><h2>Monthly sales</h2><p>Non-cancelled order totals; pending cash-on-delivery orders are included.</p></div><span>{dashboard.metrics.activeProducts} active products</span></div>
                <div className="sales-chart" role="img" aria-label="Monthly sales for the last six months">
                  {dashboard.metrics.monthlySales.map((month) => {
                    const amount = Number(month.total);
                    return (
                      <div className="sales-chart-column" key={month.month}>
                        <strong>{formatPrice(amount)}</strong>
                        <div className="sales-chart-track"><span style={{ height: `${amount > 0 ? Math.max((amount / maxMonthlySales) * 100, 5) : 0}%` }} /></div>
                        <small>{month.month}</small>
                      </div>
                    );
                  })}
                </div>
              </section>

              <section className="business-panel">
                <div className="business-panel-heading"><div><h2>Orders to confirm</h2><p>Confirm orders you’re ready to fulfill.</p></div><button className="business-text-button" onClick={() => setView("orders")}>View all orders →</button></div>
                <OrderList orders={dashboard.orders.filter((order) => order.status === "PENDING").slice(0, 4)} confirmingOrderId={confirmingOrderId} onConfirm={confirmOrder} />
              </section>
            </>
          )}

          {view === "products" && (
            <div className="business-product-layout">
              <section className="business-panel business-product-form-panel">
                <div className="business-panel-heading"><div><h2>Add a product</h2><p>New products are reviewed by an admin before they go live.</p></div></div>
                <form className="business-product-form" onSubmit={createProduct}>
                  <label>Product name<input value={productForm.name} onChange={(event) => setProductForm({ ...productForm, name: event.target.value })} required maxLength={160} /></label>
                  <label>Brand<input value={productForm.brand} onChange={(event) => setProductForm({ ...productForm, brand: event.target.value })} required maxLength={100} /></label>
                  <label className="business-field-wide">Description<textarea value={productForm.description} onChange={(event) => setProductForm({ ...productForm, description: event.target.value })} required maxLength={2000} rows={3} /></label>
                  <label>Category<select value={productForm.categoryId} onChange={(event) => setProductForm({ ...productForm, categoryId: event.target.value })} required><option value="">Choose category</option>{dashboard.categories.map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}</select></label>
                  <label>Price (৳)<input type="number" value={productForm.price} onChange={(event) => setProductForm({ ...productForm, price: event.target.value })} required min="0.01" step="0.01" /></label>
                  <label>Discount price (৳)<input type="number" value={productForm.discountPrice} onChange={(event) => setProductForm({ ...productForm, discountPrice: event.target.value })} min="0.01" step="0.01" /></label>
                  {hasSizeInventory ? (
                    <fieldset className="business-size-picker business-field-wide">
                      <legend>Available sizes and stock</legend>
                      <small>Select each size you sell and enter its available quantity.</small>
                      <label className="business-size-system">
                        Size system
                        <select
                          value={productForm.sizeSystem}
                          onChange={(event) => {
                            const sizeSystem = event.target.value;
                            if (sizeSystem !== "LETTER" && sizeSystem !== "NUMERIC") return;
                            setProductForm({ ...productForm, sizeSystem });
                            setSelectedSizes([]);
                            setSizeStocks({});
                          }}
                        >
                          <option value="LETTER">Letter sizes (S–XXL)</option>
                          <option value="NUMERIC">Numeric sizes (36–44)</option>
                        </select>
                      </label>
                      <div className="business-size-options">
                        {sizesForSystem(productForm.sizeSystem).map((size) => {
                          const checked = selectedSizes.includes(size);
                          return (
                            <label className="business-size-option" key={size}>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(event) => {
                                  setSelectedSizes((current) => event.target.checked
                                    ? [...current, size]
                                    : current.filter((value) => value !== size));
                                }}
                              />
                              <span>{size}</span>
                            </label>
                          );
                        })}
                      </div>
                      {selectedSizes.map((size) => (
                        <label className="business-size-stock" key={size}>
                          Size {size} stock
                          <input
                            type="number"
                            value={sizeStocks[size] ?? "0"}
                            min="0"
                            max="2147483647"
                            step="1"
                            required
                            onChange={(event) => setSizeStocks({ ...sizeStocks, [size]: event.target.value })}
                          />
                        </label>
                      ))}
                      <p className="business-size-total">Total available stock: <strong>{selectedSizeTotal}</strong></p>
                    </fieldset>
                  ) : (
                    <label>Available quantity<input type="number" value={productForm.stockQuantity} onChange={(event) => setProductForm({ ...productForm, stockQuantity: event.target.value })} required min="0" max="2147483647" step="1" /></label>
                  )}
                  <label className="business-field-wide">Product images<input type="file" multiple accept="image/jpeg,image/png,image/webp" onChange={(event) => {
                    const selected = Array.from(event.target.files || []);
                    if (selected.length > 8 || selected.some((image) => image.size > 5 * 1024 * 1024)) {
                      setError("Choose up to 8 images, each 5 MB or smaller.");
                      event.target.value = "";
                      return;
                    }
                    setError("");
                    setProductImages(selected);
                  }} /><small>Up to 8 JPEG, PNG, or WebP images · maximum 5 MB each</small></label>
                  {productImagePreviews.length > 0 && <div className="business-image-previews business-field-wide">{productImagePreviews.map((preview, index) => <img src={preview} alt={`Selected product image ${index + 1}`} key={preview} />)}</div>}
                  {productImages.length > 0 && <button className="business-text-button business-field-wide" type="button" onClick={() => setProductImages([])}>Clear selected images</button>}
                  <button className="profile-save business-field-wide" disabled={savingProduct}>{savingProduct ? "Submitting…" : "Submit for review"}</button>
                </form>
              </section>
              <section className="business-panel">
                <div className="business-panel-heading"><div><h2>Your product listings</h2><p>{dashboard.products.length} total listings</p></div></div>
                <ProductList
                  products={dashboard.products}
                  updatingProductId={updatingProductId}
                  onUpdateAvailability={updateProductAvailability}
                  onUpdateStock={updateProductStock}
                  onUpdateVariantStock={updateProductVariantStock}
                  onAddSizes={addProductSizes}
                  onUpdatePricing={updateProductPricing}
                  onRemoveProduct={removeProduct}
                  uploadingImageProductId={uploadingImageProductId}
                  onUploadImages={uploadProductImages}
                />
              </section>
            </div>
          )}

          {view === "orders" && (
            <section className="business-panel">
              <div className="business-panel-heading"><div><h2>Customer orders</h2><p>Review delivery details and confirm orders for fulfillment.</p></div></div>
              <OrderList orders={dashboard.orders} confirmingOrderId={confirmingOrderId} onConfirm={confirmOrder} />
            </section>
          )}
        </div>
      </section>
    </main>
  );
}

function OrderList({
  orders,
  confirmingOrderId,
  onConfirm,
}: {
  orders: BusinessOrder[];
  confirmingOrderId: string;
  onConfirm: (id: string) => void;
}) {
  if (orders.length === 0) return <p className="business-empty">No orders here yet.</p>;
  return (
    <ul className="business-order-list">
      {orders.map((order) => (
        <li key={order.id}>
          <div className="business-order-heading">
            <div><strong>{order.order.orderNumber}</strong><small>{formatDate(order.createdAt)} · {order.order.payments[0]?.paymentMethod === "SSLCOMMERZ"
              ? `SSLCommerz · ${order.order.paymentStatus}`
              : `Cash on delivery · ${order.order.paymentStatus}`}</small></div>
            <span className={`business-order-status status-${order.status.toLowerCase()}`}>{order.status}</span>
          </div>
          <div className="business-order-body">
            <div className="business-order-items">
              {order.items.map((item, index) => <span key={`${order.id}-${index}`}>{item.productNameSnapshot}{item.variant?.variantName === "Size" ? ` · Size ${item.variant.variantValue}` : ""} × {item.quantity}</span>)}
            </div>
            <div className="business-order-address">
              <strong>{order.order.shippingAddressSnapshot.fullName} · {order.order.shippingAddressSnapshot.phone}</strong>
              <span>{order.order.shippingAddressSnapshot.addressLine}, {order.order.shippingAddressSnapshot.city}, {order.order.shippingAddressSnapshot.postalCode}</span>
            </div>
          </div>
          <div className="business-order-footer">
            <span>Total <strong>{formatPrice(order.subtotal)}</strong></span>
            {order.status === "PENDING" && <button className="profile-save" type="button" onClick={() => onConfirm(order.id)} disabled={confirmingOrderId === order.id}>{confirmingOrderId === order.id ? "Confirming…" : "Confirm order"}</button>}
          </div>
        </li>
      ))}
    </ul>
  );
}

function ProductList({
  products,
  updatingProductId,
  onUpdateAvailability,
  onUpdateStock,
  onUpdateVariantStock,
  onAddSizes,
  onUpdatePricing,
  onRemoveProduct,
  uploadingImageProductId,
  onUploadImages,
}: {
  products: Product[];
  updatingProductId: string;
  onUpdateAvailability: (productId: string, inStock: boolean) => void;
  onUpdateStock: (productId: string, stockQuantity: number) => void;
  onUpdateVariantStock: (productId: string, variantId: string, stockQuantity: number) => void;
  onAddSizes: (
    productId: string,
    sizeSystem: ClothingSizeSystem,
    sizes: { size: string; stockQuantity: number }[],
  ) => Promise<boolean>;
  onUpdatePricing: (productId: string, price: string, discountPrice: string) => void;
  onRemoveProduct: (product: Product) => void;
  uploadingImageProductId: string;
  onUploadImages: (productId: string, images: File[]) => void;
}) {
  const [stockQuantities, setStockQuantities] = useState<Record<string, string>>({});
  const [variantStockQuantities, setVariantStockQuantities] = useState<Record<string, string>>({});
  const [newSizeSystems, setNewSizeSystems] = useState<Record<string, ClothingSizeSystem>>({});
  const [newSizeSelections, setNewSizeSelections] = useState<Record<string, string[]>>({});
  const [newSizeStocks, setNewSizeStocks] = useState<Record<string, string>>({});
  const [priceValues, setPriceValues] = useState<Record<string, { price: string; discountPrice: string }>>({});

  useEffect(() => {
    setStockQuantities(Object.fromEntries(products.map((product) => [product.id, String(product.stockQuantity)])));
    setVariantStockQuantities(Object.fromEntries(products.flatMap((product) => product.variants
      .filter((variant) => variant.variantName === "Size")
      .map((variant) => [variant.id, String(variant.stockQuantity)]))));
  }, [products]);

  useEffect(() => {
    setPriceValues(Object.fromEntries(products.map((product) => [product.id, {
      price: String(product.price),
      discountPrice: product.discountPrice === null ? "" : String(product.discountPrice),
    }])));
  }, [products]);

  if (products.length === 0) return <p className="business-empty">You haven’t listed any products yet.</p>;
  return (
    <ul className="business-product-list">
      {products.map((product) => {
        const sizeVariants = sortClothingSizes(product.variants.filter((variant) => variant.variantName === "Size"));
        const existingSystems = new Set(sizeVariants.map((variant) => sizeSystemForValue(variant.variantValue)));
        const mixedSizeSystems = sizeVariants.some((variant) => !sizeSystemForValue(variant.variantValue)) || existingSystems.size > 1;
        const existingSystem = !mixedSizeSystems ? existingSystems.values().next().value : undefined;
        const sizeSystem = existingSystem || newSizeSystems[product.id] || "LETTER";
        const listedSizes = new Set(sizeVariants.map((variant) => variant.variantValue));
        const availableSizes = mixedSizeSystems
          ? []
          : sizesForSystem(sizeSystem).filter((size) => !listedSizes.has(size));
        const selectedNewSizes = newSizeSelections[product.id] || [];
        const selectedNewSizeTotal = selectedNewSizes.reduce(
          (total, size) => total + Number(newSizeStocks[`${product.id}:${size}`] || 0),
          0,
        );
        return (
        <li key={product.id}>
          {product.images[0]?.imageUrl ? <img src={product.images[0].imageUrl} alt="" /> : <span className="business-product-placeholder">▦</span>}
          <span className="business-product-info"><strong>{product.name}</strong><small>{product.category.name} · {product.brand}</small></span>
          <span className="business-product-price">
            {formatPrice(product.discountPrice || product.price)}
            {product.discountPrice && <small>Regular {formatPrice(product.price)}</small>}
          </span>
          <span className="business-product-actions">
            <span className={product.stockQuantity > 0 ? "business-stock-status business-stock-available" : "business-stock-status business-stock-unavailable"}>
              {product.stockQuantity > 0 ? `${product.stockQuantity} in stock` : "Out of stock"}
            </span>
            <span className={`business-order-status status-${product.status.toLowerCase()}`}>
              {product.status === "ACTIVE" ? "Published"
                : product.status === "INACTIVE" ? "Hidden"
                  : product.status === "PENDING" ? "Pending review"
                    : product.status === "REJECTED" ? "Rejected" : "Draft"}
            </span>
            {(product.status === "ACTIVE" || product.status === "INACTIVE") && (
              <button
                className="business-stock-toggle"
                type="button"
                onClick={() => onUpdateAvailability(product.id, product.status !== "ACTIVE")}
                disabled={updatingProductId === product.id}
              >
                {updatingProductId === product.id
                  ? "Updating…"
                  : product.status === "ACTIVE" ? "Hide listing" : "Publish listing"}
              </button>
            )}
          <label className="business-stock-toggle business-image-upload-label">
            {uploadingImageProductId === product.id ? "Uploading…" : "Add images"}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              disabled={uploadingImageProductId === product.id}
              aria-label={`Add images to ${product.name}`}
              onChange={(event) => {
                onUploadImages(product.id, Array.from(event.currentTarget.files || []));
                event.currentTarget.value = "";
              }}
            />
          </label>
            <button
              className="business-stock-toggle business-remove-product"
              type="button"
              onClick={() => onRemoveProduct(product)}
              disabled={updatingProductId === product.id}
            >
              {updatingProductId === product.id ? "Updating…" : "Remove product"}
            </button>
          </span>
          <form
            className="business-price-editor"
            onSubmit={(event) => {
              event.preventDefault();
              const values = priceValues[product.id];
              if (values) onUpdatePricing(product.id, values.price, values.discountPrice);
            }}
          >
            <label>
              Price (৳)
              <input
                type="number"
                min="0.01"
                step="0.01"
                required
                value={priceValues[product.id]?.price ?? ""}
                onChange={(event) => setPriceValues({
                  ...priceValues,
                  [product.id]: { ...priceValues[product.id], price: event.target.value, discountPrice: priceValues[product.id]?.discountPrice ?? "" },
                })}
              />
            </label>
            <label>
              Discount price (৳)
              <input
                type="number"
                min="0.01"
                step="0.01"
                placeholder="No discount"
                value={priceValues[product.id]?.discountPrice ?? ""}
                onChange={(event) => setPriceValues({
                  ...priceValues,
                  [product.id]: { price: priceValues[product.id]?.price ?? String(product.price), discountPrice: event.target.value },
                })}
              />
            </label>
            <button type="submit" className="business-stock-toggle" disabled={updatingProductId === product.id}>
              {updatingProductId === product.id ? "Saving…" : "Update price"}
            </button>
          </form>
          {sizeVariants.length > 0 ? (
            <div className="business-size-stock-list">
              {sizeVariants.map((variant) => (
                <form
                  className="business-stock-editor"
                  key={variant.id}
                  onSubmit={(event) => {
                    event.preventDefault();
                    onUpdateVariantStock(product.id, variant.id, Number(variantStockQuantities[variant.id]));
                  }}
                >
                  <label>
                    Size {variant.variantValue} units
                    <input
                      type="number"
                      min="0"
                      max="2147483647"
                      step="1"
                      required
                      value={variantStockQuantities[variant.id] ?? variant.stockQuantity}
                      onChange={(event) => setVariantStockQuantities({ ...variantStockQuantities, [variant.id]: event.target.value })}
                    />
                  </label>
                  <button type="submit" className="business-stock-toggle" disabled={updatingProductId === product.id}>
                    {updatingProductId === product.id ? "Saving…" : "Update size stock"}
                  </button>
                </form>
              ))}
            </div>
          ) : (
            <form
              className="business-stock-editor"
              onSubmit={(event) => {
                event.preventDefault();
                onUpdateStock(product.id, Number(stockQuantities[product.id]));
              }}
            >
              <label>
                Available units
                <input
                  type="number"
                  min="0"
                  max="2147483647"
                  step="1"
                  required
                  value={stockQuantities[product.id] ?? product.stockQuantity}
                  onChange={(event) => setStockQuantities({ ...stockQuantities, [product.id]: event.target.value })}
                />
              </label>
              <button type="submit" className="business-stock-toggle" disabled={updatingProductId === product.id}>
                {updatingProductId === product.id ? "Saving…" : "Update stock"}
              </button>
            </form>
          )}
          {sizedCategorySlugs.has(product.category.slug) && (
            <form
              className="business-size-add-form"
              onSubmit={(event) => {
                event.preventDefault();
                if (selectedNewSizes.length === 0) return;
                const sizes = selectedNewSizes.map((size) => ({
                  size,
                  stockQuantity: Number(newSizeStocks[`${product.id}:${size}`] || 0),
                }));
                void onAddSizes(product.id, sizeSystem, sizes).then((added) => {
                  if (added) {
                    setNewSizeSelections({ ...newSizeSelections, [product.id]: [] });
                  }
                });
              }}
            >
              <strong>{sizeVariants.length === 0 ? "Set up size inventory" : "Add another size"}</strong>
              {mixedSizeSystems ? (
                <small>This listing has mixed or unsupported size systems. Its existing size stock can still be updated.</small>
              ) : (
                <>
                  {existingSystem ? (
                    <small>Size system: {existingSystem === "LETTER" ? "Letter sizes (S–XXL)" : "Numeric sizes (36–44)"}</small>
                  ) : (
                    <>
                      {sizeVariants.length === 0 && <small>Adding sizes replaces the unassigned stock with the total you enter below.</small>}
                      <label className="business-size-system">
                        Size system
                        <select
                          value={sizeSystem}
                          onChange={(event) => {
                            const nextSystem = event.target.value;
                            if (nextSystem !== "LETTER" && nextSystem !== "NUMERIC") return;
                            setNewSizeSystems({ ...newSizeSystems, [product.id]: nextSystem });
                            setNewSizeSelections({ ...newSizeSelections, [product.id]: [] });
                          }}
                        >
                          <option value="LETTER">Letter sizes (S–XXL)</option>
                          <option value="NUMERIC">Numeric sizes (36–44)</option>
                        </select>
                      </label>
                    </>
                  )}
                  {availableSizes.length > 0 ? (
                    <>
                      <div className="business-size-options">
                        {availableSizes.map((size) => (
                          <label className="business-size-option" key={size}>
                            <input
                              type="checkbox"
                              checked={selectedNewSizes.includes(size)}
                              onChange={(event) => {
                                const nextSelection = event.target.checked
                                  ? [...selectedNewSizes, size]
                                  : selectedNewSizes.filter((selected) => selected !== size);
                                setNewSizeSelections({ ...newSizeSelections, [product.id]: nextSelection });
                              }}
                            />
                            <span>{size}</span>
                          </label>
                        ))}
                      </div>
                      {selectedNewSizes.map((size) => (
                        <label className="business-size-stock" key={size}>
                          Size {size} stock
                          <input
                            type="number"
                            min="0"
                            max="2147483647"
                            step="1"
                            required
                            value={newSizeStocks[`${product.id}:${size}`] ?? "0"}
                            onChange={(event) => setNewSizeStocks({
                              ...newSizeStocks,
                              [`${product.id}:${size}`]: event.target.value,
                            })}
                          />
                        </label>
                      ))}
                      {selectedNewSizes.length > 0 && (
                        <p className="business-size-total">
                          {sizeVariants.length === 0 ? "Product stock after setup" : "Product stock after adding sizes"}:{" "}
                          <strong>{sizeVariants.length === 0 ? selectedNewSizeTotal : product.stockQuantity + selectedNewSizeTotal}</strong>
                        </p>
                      )}
                      <button type="submit" className="business-stock-toggle" disabled={updatingProductId === product.id || selectedNewSizes.length === 0}>
                        {updatingProductId === product.id ? "Saving…" : "Add selected sizes"}
                      </button>
                    </>
                  ) : (
                    <small>All sizes in this system are already listed.</small>
                  )}
                </>
              )}
            </form>
          )}
        </li>
      );
      })}
    </ul>
  );
}
