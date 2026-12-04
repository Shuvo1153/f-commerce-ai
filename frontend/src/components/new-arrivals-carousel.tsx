"use client";

import { PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CatalogProduct, formatPrice } from "../lib/product-catalog";

const apiUrl = "/api/v1";
const refreshIntervalMs = 15000;
const slideIntervalMs = 3000;

type NewArrival = CatalogProduct & {
  approvedAt: string;
  images: NonNullable<CatalogProduct["images"]>;
};

export default function NewArrivalsCarousel() {
  const [products, setProducts] = useState<NewArrival[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const pointerStartX = useRef<number | null>(null);
  const suppressClick = useRef(false);
  const productIds = products.map(({ id }) => id).join(",");

  useEffect(() => {
    let active = true;
    const loadProducts = async () => {
      try {
        const response = await fetch(`${apiUrl}/products/new-arrivals`, { cache: "no-store" });
        if (!response.ok) throw new Error("New arrivals could not be loaded.");
        const result = await response.json() as NewArrival[];
        if (!Array.isArray(result)) throw new Error("New arrivals returned an invalid response.");
        if (active) {
          setProducts(result);
          setError("");
        }
      } catch (requestError) {
        if (active) {
          console.error("New arrivals request failed.", requestError);
          setError(requestError instanceof Error ? requestError.message : "New arrivals could not be loaded.");
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    void loadProducts();
    const interval = window.setInterval(loadProducts, refreshIntervalMs);
    window.addEventListener("focus", loadProducts);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener("focus", loadProducts);
    };
  }, []);

  useEffect(() => {
    setActiveIndex(0);
  }, [productIds]);

  useEffect(() => {
    if (products.length < 2) return;
    const timeout = window.setTimeout(() => {
      setActiveIndex((current) => (current + 1) % products.length);
    }, slideIntervalMs);
    return () => window.clearTimeout(timeout);
  }, [activeIndex, products.length]);

  function moveBy(offset: number) {
    if (products.length < 2) return;
    setActiveIndex((current) => (current + offset + products.length) % products.length);
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLElement>) {
    if (pointerStartX.current === null) return;
    const distance = event.clientX - pointerStartX.current;
    pointerStartX.current = null;
    if (Math.abs(distance) < 45) return;
    suppressClick.current = true;
    moveBy(distance < 0 ? 1 : -1);
    window.setTimeout(() => {
      suppressClick.current = false;
    }, 350);
  }

  const heading = (
    <div className="new-arrivals-heading">
      <div>
        <span className="section-kicker">JUST APPROVED</span>
        <h2 id="new-arrivals-heading">New arrivals</h2>
        <p>Fresh finds from sellers across the marketplace.</p>
      </div>
      {products.length > 0 && <span className="new-arrivals-count">{products.length} new finds</span>}
    </div>
  );

  return (
    <section className="new-arrivals-section" aria-labelledby="new-arrivals-heading">
      {heading}
      {products.length > 0 ? (
        <div
          className="new-arrivals-stage"
          onPointerDown={(event) => {
            if (event.pointerType === "mouse" && event.button !== 0) return;
            pointerStartX.current = event.clientX;
          }}
          onPointerUp={handlePointerUp}
          onPointerCancel={() => { pointerStartX.current = null; }}
          onClickCapture={(event) => {
            if (suppressClick.current) {
              event.preventDefault();
              event.stopPropagation();
              suppressClick.current = false;
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft") {
              event.preventDefault();
              moveBy(-1);
            } else if (event.key === "ArrowRight") {
              event.preventDefault();
              moveBy(1);
            }
          }}
          aria-label="New arrival products. Use the arrow keys or swipe to browse."
          tabIndex={0}
        >
          {products.map((product, index) => {
            const forwardOffset = (index - activeIndex + products.length) % products.length;
            const offset = forwardOffset > products.length / 2 ? forwardOffset - products.length : forwardOffset;
            if (Math.abs(offset) > 1) return null;
            const isActive = offset === 0;
            const image = product.images[0];
            return (
              <article
                className={`new-arrival-card${isActive ? " is-active" : ""}`}
                key={product.id}
                style={{
                  transform: `translateX(calc(-50% + ${offset * 104}%)) scale(${isActive ? 1 : 0.88})`,
                  zIndex: isActive ? 2 : 1,
                }}
                aria-hidden={!isActive}
              >
                <Link
                  className="new-arrival-image-link"
                  href={`/products/${product.id}`}
                  tabIndex={isActive ? 0 : -1}
                  aria-label={`View ${product.name}`}
                >
                  <img src={image.imageUrl} alt={product.name} />
                  <span className="new-arrival-badge">NEW</span>
                </Link>
                <div className="new-arrival-information">
                  <span className="product-category">{product.category?.name || product.brand}</span>
                  <h3><Link href={`/products/${product.id}`} tabIndex={isActive ? 0 : -1}>{product.name}</Link></h3>
                  <div className="new-arrival-meta">
                    <span>{product.seller?.businessName || "Marketplace seller"}</span>
                    <strong>{formatPrice(product.discountPrice || product.price)}</strong>
                  </div>
                </div>
              </article>
            );
          })}
          {products.length > 1 && (
            <>
              <button className="new-arrival-arrow new-arrival-previous" type="button" onClick={() => moveBy(-1)} aria-label="Previous new arrival">‹</button>
              <button className="new-arrival-arrow new-arrival-next" type="button" onClick={() => moveBy(1)} aria-label="Next new arrival">›</button>
              <div className="new-arrival-dots" aria-label="Choose a new arrival">
                {products.map((product, index) => (
                  <button
                    className={`new-arrival-dot${index === activeIndex ? " is-active" : ""}`}
                    type="button"
                    key={product.id}
                    onClick={() => setActiveIndex(index)}
                    aria-label={`Show ${product.name}`}
                    aria-current={index === activeIndex ? "true" : undefined}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="new-arrivals-message" role={error ? "alert" : "status"}>
          {loading ? <><span className="spinner" />Loading new arrivals…</> : error || "New products approved by our team will appear here."}
        </div>
      )}
      {products.length > 0 && error && <p className="new-arrivals-refresh-note" role="status">{error} Showing the latest available products.</p>}
    </section>
  );
}
