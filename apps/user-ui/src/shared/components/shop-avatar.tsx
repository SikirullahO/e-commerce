"use client";

import React, { useState } from "react";

/** The shop's logo, or its first letter when there is none or it fails to load. */
const ShopAvatar = ({ name, url, size }: { name: string; url: string | null; size: number }) => {
  const [failed, setFailed] = useState(false);
  const style = { width: size, height: size };
  const ring = "rounded-full border-4 border-white shadow bg-white shrink-0";

  if (!url || failed) {
    return (
      <div
        style={{ ...style, fontSize: size * 0.4 }}
        className={`${ring} flex items-center justify-center bg-amber-100 font-bold text-brand`}
        aria-hidden="true"
      >
        {name.trim().charAt(0).toUpperCase() || "?"}
      </div>
    );
  }
  return (
    <img
      src={url}
      alt=""
      style={style}
      onError={() => setFailed(true)}
      className={`${ring} object-cover`}
    />
  );
};

export default ShopAvatar;
