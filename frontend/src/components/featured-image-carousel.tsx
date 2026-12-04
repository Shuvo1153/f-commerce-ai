"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

export default function FeaturedImageCarousel({
  productId,
  productName,
  images,
}: {
  productId: string;
  productName: string;
  images: { id: string; imageUrl: string }[];
}) {
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (images.length < 2) return;
    const timer = window.setTimeout(() => {
      setActiveIndex((index) => (index + 1) % images.length);
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [activeIndex, images.length]);

  useEffect(() => setActiveIndex(0), [images.length]);

  function showImage(index: number) {
    setActiveIndex((index + images.length) % images.length);
  }

  return (
    <div className="featured-carousel" aria-label={`${productName} product images`}>
      {images.length > 0 ? (
        <Link href={`/products/${productId}`} className="featured-carousel-link" aria-label={`View ${productName} details`}>
          <div
            className="featured-carousel-track"
            style={{
              width: `${images.length * 100}%`,
              transform: `translateX(-${activeIndex * (100 / images.length)}%)`,
            }}
          >
            {images.map((image, index) => (
              <div className="featured-carousel-slide" style={{ width: `${100 / images.length}%` }} key={image.id}>
                <img src={image.imageUrl} alt={`${productName} image ${index + 1}`} loading="lazy" />
              </div>
            ))}
          </div>
        </Link>
      ) : (
        <Link href={`/products/${productId}`} className="featured-carousel-placeholder" aria-label={`View ${productName} details`}>
          <span aria-hidden="true">▦</span>
          <span>View product</span>
        </Link>
      )}
      {images.length > 1 && (
        <>
          <button
            type="button"
            className="featured-carousel-arrow featured-carousel-previous"
            onClick={() => showImage(activeIndex - 1)}
            aria-label={`Previous image of ${productName}`}
          >‹</button>
          <button
            type="button"
            className="featured-carousel-arrow featured-carousel-next"
            onClick={() => showImage(activeIndex + 1)}
            aria-label={`Next image of ${productName}`}
          >›</button>
          <div className="featured-carousel-dots" aria-label="Choose product image">
            {images.map((image, index) => (
              <button
                type="button"
                key={image.id}
                className={index === activeIndex ? "featured-carousel-dot active" : "featured-carousel-dot"}
                onClick={() => showImage(index)}
                aria-label={`Show image ${index + 1} of ${productName}`}
                aria-current={index === activeIndex}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
