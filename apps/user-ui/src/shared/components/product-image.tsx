"use client";

import React, { useEffect, useRef, useState } from "react";
import { ImageOff } from "lucide-react";

type Props = {
  src: string | null | undefined;
  alt: string;
  /** Classes for the image and for the placeholder (size, rounding, fit). */
  className?: string;
  /** Load straight away (main image above the fold) instead of lazily. */
  eager?: boolean;
  /** Placeholder style: light for white cards, dark for coloured banners. */
  tone?: "light" | "dark";
};

/**
 * A product photo that falls back to a neutral placeholder when there is no
 * photo or it fails to load, instead of a broken-image icon and alt text.
 */
const ProductImage = ({ src, alt, className = "", eager = false, tone = "light" }: Props) => {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const imageRef = useRef<HTMLImageElement>(null);

  // A server-rendered image can fail before React attaches onError, so check
  // its state once mounted.
  useEffect(() => {
    const image = imageRef.current;
    if (src && image?.complete && image.naturalWidth === 0) setFailedSrc(src);
  }, [src]);

  if (!src || failedSrc === src) {
    return (
      <div
        role="img"
        aria-label={`${alt} (no photo available)`}
        className={`flex flex-col items-center justify-center gap-2 ${
          tone === "dark" ? "bg-white/10 text-white/60" : "bg-gray-50 text-gray-400"
        } ${className}`}
      >
        <ImageOff size={28} aria-hidden="true" />
        <span className="text-xs" aria-hidden="true">
          No image yet
        </span>
      </div>
    );
  }

  return (
    <img
      ref={imageRef}
      src={src}
      alt={alt}
      loading={eager ? "eager" : "lazy"}
      onError={() => setFailedSrc(src)}
      className={className}
    />
  );
};

export default ProductImage;
