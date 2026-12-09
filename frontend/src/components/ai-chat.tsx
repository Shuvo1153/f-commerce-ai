"use client";

import { ChangeEvent, FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { getProductImage } from "../lib/product-catalog";

const apiUrl = "/api/v1";

type ChatProduct = {
  id: string;
  name: string;
  brand: string;
  description: string;
  price: string | number;
  discountPrice: string | number | null;
  category: { name: string };
  imageUrl: string | null;
  inStock: boolean;
};

type ChatMessage = {
  role: "user" | "assistant";
  content: string;
  imageUrl?: string;
  products?: ChatProduct[];
  showPopularOptions?: boolean;
};

const maxImageSize = 5 * 1024 * 1024;
const allowedImageTypes = ["image/jpeg", "image/png", "image/webp"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isChatProduct(value: unknown): value is ChatProduct {
  if (!isRecord(value) || !isRecord(value.category)) return false;
  return typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.brand === "string" &&
    typeof value.description === "string" &&
    (typeof value.price === "string" || typeof value.price === "number") &&
    (value.discountPrice === null || typeof value.discountPrice === "string" || typeof value.discountPrice === "number") &&
    typeof value.category.name === "string" &&
    (value.imageUrl === null || typeof value.imageUrl === "string") &&
    typeof value.inStock === "boolean";
}

function parseChatResponse(value: unknown): {
  reply: string;
  products: ChatProduct[];
  showPopularOptions: boolean;
} | null {
  if (!isRecord(value) || typeof value.reply !== "string" ||
      !Array.isArray(value.products) || !value.products.every(isChatProduct) ||
      (value.showPopularOptions !== undefined && typeof value.showPopularOptions !== "boolean")) {
    return null;
  }
  return {
    reply: value.reply,
    products: value.products,
    showPopularOptions: value.showPopularOptions === true,
  };
}

function toChatProduct(value: unknown, assumeInStock = false): ChatProduct | null {
  if (!isRecord(value)) return null;
  const images = Array.isArray(value.images) ? value.images.filter(isRecord) : [];
  const productImage = images.find((image) => image.isPrimary === true && typeof image.imageUrl === "string") ||
    images.find((image) => typeof image.imageUrl === "string");
  const product = {
    id: value.id,
    name: value.name,
    brand: value.brand,
    description: value.description,
    price: value.price,
    discountPrice: value.discountPrice,
    category: value.category,
    imageUrl: typeof value.imageUrl === "string"
      ? value.imageUrl
      : productImage && typeof productImage.imageUrl === "string" ? productImage.imageUrl : null,
    inStock: typeof value.inStock === "boolean" ? value.inStock : assumeInStock,
  };
  return isChatProduct(product) ? product : null;
}

function parseFeaturedProducts(value: unknown): ChatProduct[] {
  if (!Array.isArray(value)) return [];
  const products: ChatProduct[] = [];
  const seen = new Set<string>();
  for (const section of value) {
    if (!isRecord(section) || !Array.isArray(section.products)) continue;
    for (const entry of section.products) {
      const product = isRecord(entry) ? toChatProduct(entry.product, true) : null;
      if (product && !seen.has(product.id)) {
        seen.add(product.id);
        products.push(product);
      }
    }
  }
  return products.slice(0, 3);
}

function parseCatalogProducts(value: unknown): ChatProduct[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((product) => toChatProduct(product))
    .filter((product): product is ChatProduct => product !== null && product.inStock)
    .slice(0, 3);
}

function getErrorMessage(value: unknown) {
  if (!isRecord(value)) return "The assistant couldn’t respond. Please try again.";
  if (typeof value.message === "string") return value.message;
  if (Array.isArray(value.message) && value.message.every((item) => typeof item === "string")) {
    return value.message.join(" ");
  }
  return "The assistant couldn’t respond. Please try again.";
}

function formatPrice(value: string | number) {
  return `৳${Number(value).toLocaleString("en-BD", { maximumFractionDigits: 0 })}`;
}

export default function AiChat() {
  const [isOpen, setIsOpen] = useState(false);
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: "assistant",
      content: "Hi! I can help you find and compare products in our store. What are you looking for?",
    },
  ]);
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState("");
  const [selectedImage, setSelectedImage] = useState<File | null>(null);
  const [selectedImagePreview, setSelectedImagePreview] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const selectedPreviewRef = useRef<string | null>(null);
  const previewUrlsRef = useRef(new Set<string>());

  useEffect(() => {
    if (isOpen) bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [isOpen, isSending, messages]);

  useEffect(() => () => {
    for (const previewUrl of previewUrlsRef.current) URL.revokeObjectURL(previewUrl);
    previewUrlsRef.current.clear();
  }, []);

  function selectImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    if (!allowedImageTypes.includes(file.type)) {
      setError("Choose a JPG, JPEG, PNG, or WebP image.");
      return;
    }
    if (file.size > maxImageSize) {
      setError("Images must be 5 MB or smaller.");
      return;
    }

    if (selectedPreviewRef.current) {
      URL.revokeObjectURL(selectedPreviewRef.current);
      previewUrlsRef.current.delete(selectedPreviewRef.current);
    }
    const previewUrl = URL.createObjectURL(file);
    selectedPreviewRef.current = previewUrl;
    previewUrlsRef.current.add(previewUrl);
    setSelectedImage(file);
    setSelectedImagePreview(previewUrl);
    setError("");
  }

  function removeSelectedImage() {
    if (selectedPreviewRef.current) {
      URL.revokeObjectURL(selectedPreviewRef.current);
      previewUrlsRef.current.delete(selectedPreviewRef.current);
      selectedPreviewRef.current = null;
    }
    setSelectedImage(null);
    setSelectedImagePreview(null);
    if (imageInputRef.current) imageInputRef.current.value = "";
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = input.trim();
    if ((!message && !selectedImage) || isSending) return;

    const submittedMessage = message || "Find products similar to this uploaded image.";
    const submittedImage = selectedImage;
    const submittedPreview = submittedImage ? URL.createObjectURL(submittedImage) : null;
    if (submittedPreview) previewUrlsRef.current.add(submittedPreview);
    const history = messages.slice(-8).map(({ role, content }) => ({ role, content }));
    setMessages((current) => [...current, {
      role: "user",
      content: submittedMessage,
      ...(submittedPreview ? { imageUrl: submittedPreview } : {}),
    }]);
    setInput("");
    setError("");
    setIsSending(true);

    try {
      const requestBody = submittedImage
        ? (() => {
          const formData = new FormData();
          formData.append("message", submittedMessage);
          formData.append("history", JSON.stringify(history));
          formData.append("image", submittedImage);
          return formData;
        })()
        : JSON.stringify({ message: submittedMessage, history });
      const response = await fetch(`${apiUrl}/ai/chat`, {
        method: "POST",
        ...(!submittedImage ? { headers: { "Content-Type": "application/json" } } : {}),
        body: requestBody,
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(getErrorMessage(body));
      const result = parseChatResponse(body);
      if (!result) throw new Error("The assistant returned an invalid response. Please try again.");
      setMessages((current) => [...current, {
        role: "assistant",
        content: result.reply,
        products: result.products,
        showPopularOptions: result.showPopularOptions,
      }]);
      if (submittedImage) {
        if (selectedPreviewRef.current) {
          URL.revokeObjectURL(selectedPreviewRef.current);
          previewUrlsRef.current.delete(selectedPreviewRef.current);
        }
        selectedPreviewRef.current = null;
        setSelectedImage(null);
        setSelectedImagePreview(null);
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The assistant couldn’t respond. Please try again.");
      setInput((current) => current.trim() ? current : submittedMessage);
    } finally {
      setIsSending(false);
    }
  }

  async function showPopularProducts(messageIndex: number) {
    if (isSending) return;
    setError("");
    setIsSending(true);
    try {
      const featuredResponse = await fetch(`${apiUrl}/featured`, { cache: "no-store" });
      if (!featuredResponse.ok) throw new Error("Featured products could not be loaded.");
      const featuredBody: unknown = await featuredResponse.json();
      if (!Array.isArray(featuredBody)) throw new Error("Featured products returned an invalid response.");

      let products = parseFeaturedProducts(featuredBody);
      let reply = "Here are some of our featured products:";
      if (products.length === 0) {
        const catalogResponse = await fetch(`${apiUrl}/products`, { cache: "no-store" });
        if (!catalogResponse.ok) throw new Error("Store products could not be loaded.");
        const catalogBody: unknown = await catalogResponse.json();
        if (!Array.isArray(catalogBody)) throw new Error("Store products returned an invalid response.");
        products = parseCatalogProducts(catalogBody);
        reply = products.length > 0
          ? "Here are a few in-stock products you might like:"
          : "I couldn't find any featured or in-stock products to recommend right now.";
      }

      setMessages((current) => [
        ...current.map((item, index) => index === messageIndex ? { ...item, showPopularOptions: false } : item),
        { role: "user", content: "Yes, Show Me" },
        { role: "assistant", content: reply, products },
      ]);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Featured products could not be loaded.");
    } finally {
      setIsSending(false);
    }
  }

  function declinePopularProducts(messageIndex: number) {
    if (isSending) return;
    setMessages((current) => [
      ...current.map((item, index) => index === messageIndex ? { ...item, showPopularOptions: false } : item),
      { role: "user", content: "No, Thanks" },
    ]);
  }

  return (
    <div className="ai-chat-widget">
      {isOpen && (
        <section id="ai-chat-panel" className="ai-chat-panel" aria-label="F-Commerce shopping assistant">
          <header className="ai-chat-header">
            <span className="ai-chat-mark" aria-hidden="true">✦</span>
            <div>
              <strong>Shopping assistant</strong>
              <small>Product and shopping help</small>
            </div>
            <button type="button" className="ai-chat-close" onClick={() => setIsOpen(false)} aria-label="Close assistant">×</button>
          </header>

          <div className="ai-chat-log" role="log" aria-live="polite" aria-relevant="additions text">
            {messages.map((item, index) => (
              <div className={`ai-chat-message ai-chat-${item.role}`} key={`${item.role}-${index}`}>
                {item.imageUrl && <img className="ai-chat-message-image" src={item.imageUrl} alt="Uploaded product" />}
                <p>{item.content}</p>
                {item.products && item.products.length > 0 && (
                  <div className="ai-chat-products">
                    {item.products.map((product) => {
                      const imageUrl = product.imageUrl || getProductImage(product);
                      return (
                        <article className="ai-chat-product" key={product.id}>
                          <div className="ai-chat-product-main">
                            <img src={imageUrl} alt={product.name} loading="lazy" />
                            <div>
                              <span>{product.category.name} · {product.brand}</span>
                              <strong>{product.name}</strong>
                              <small>{formatPrice(product.discountPrice ?? product.price)}</small>
                              <small>{product.inStock ? "In Stock" : "Out of Stock"}</small>
                            </div>
                          </div>
                          <Link href={`/products/${product.id}`} onClick={() => setIsOpen(false)}>View product ↗</Link>
                        </article>
                      );
                    })}
                  </div>
                )}
                {item.showPopularOptions && (
                  <div className="ai-chat-followup-actions">
                    <button type="button" disabled={isSending} onClick={() => void showPopularProducts(index)}>Yes, Show Me</button>
                    <button type="button" disabled={isSending} onClick={() => declinePopularProducts(index)}>No, Thanks</button>
                  </div>
                )}
              </div>
            ))}
            {isSending && <p className="ai-chat-thinking"><span className="spinner" />{selectedImage ? "Analyzing your image and searching the catalog…" : "Finding a helpful answer…"}</p>}
            {error && <p className="ai-chat-error" role="alert">{error}</p>}
            <div ref={bottomRef} />
          </div>

          {messages.length === 1 && (
            <div className="ai-chat-prompts" aria-label="Suggested questions">
              <button type="button" onClick={() => setInput("Find me a gift under ৳3,000")}>Gift under ৳3,000</button>
              <button type="button" onClick={() => setInput("What electronics do you recommend?")}>Explore electronics</button>
            </div>
          )}

          <form className="ai-chat-form" onSubmit={sendMessage}>
            {selectedImage && selectedImagePreview && (
              <div className="ai-chat-attachment-preview">
                <img src={selectedImagePreview} alt="Preview of the image to send" />
                <div>
                  <strong>{selectedImage.name}</strong>
                  <small>Ready to search the catalog</small>
                </div>
                <button type="button" onClick={removeSelectedImage} disabled={isSending} aria-label="Remove attached image">×</button>
              </div>
            )}
            <div className="ai-chat-form-controls">
              <input
                ref={imageInputRef}
                className="ai-chat-file-input"
                type="file"
                accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                onChange={selectImage}
                aria-label="Choose a product image"
              />
              <button
                type="button"
                className="ai-chat-attach"
                onClick={() => imageInputRef.current?.click()}
                disabled={isSending}
                aria-label={selectedImage ? "Replace attached image" : "Attach a product image"}
                title={selectedImage ? "Replace image" : "Attach image"}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="m8.5 12.5 6.4-6.4a3.1 3.1 0 0 1 4.4 4.4l-8.5 8.5a5 5 0 0 1-7.1-7.1l8.2-8.2" />
                </svg>
              </button>
              <input
                className="ai-chat-text-input"
                aria-label="Message the shopping assistant"
                maxLength={500}
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder={selectedImage ? "Ask about this product (optional)…" : "Ask about shopping or products…"}
              />
              <button type="submit" disabled={(!input.trim() && !selectedImage) || isSending} aria-label="Send message">↑</button>
            </div>
          </form>
          <p className="ai-chat-disclaimer">Product suggestions use verified catalog details and stock. Uploaded images are sent to our AI provider for matching.</p>
        </section>
      )}

      <button
        className="ai-chat-launcher"
        type="button"
        aria-expanded={isOpen}
        aria-controls="ai-chat-panel"
        onClick={() => setIsOpen((open) => !open)}
      >
        <span aria-hidden="true">✦</span> {isOpen ? "Close" : "Ask AI"}
      </button>
    </div>
  );
}
