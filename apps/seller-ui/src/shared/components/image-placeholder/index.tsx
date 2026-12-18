import { Loader2, Pencil, WandSparkles, X } from "lucide-react";
import Image from "next/image";
import React, { useId } from "react";

export interface UploadedImage {
  fileId: string;
  file_url: string;
}

/**
 * One product image slot. It shows the image only once the upload has
 * succeeded (the parent owns the list), so a failed upload never leaves a
 * preview behind and removing an image never shifts the others.
 */
const ImagePlaceHolder = ({
  size,
  small,
  image,
  position,
  uploading,
  busy,
  onImageChange,
  onRemove,
  onEnhance,
}: {
  size: string;
  small?: boolean;
  image: UploadedImage | null;
  /** 1-based, for the buttons' names. */
  position: number;
  /** This slot is uploading. */
  uploading: boolean;
  /** Any upload or removal is running. */
  busy: boolean;
  onImageChange: (file: File) => void;
  onRemove: () => void;
  onEnhance: () => void;
}) => {
  const inputId = useId();

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Let the same file be chosen again after a failed upload.
    event.target.value = "";
    if (file) onImageChange(file);
  };

  return (
    <div
      className={`relative ${small ? "h-[180px]" : "h-[450px]"} w-full bg-[#1e1e1e] border border-gray-600 rounded-lg flex flex-col items-center justify-center`}
    >
      {image ? (
        <>
          <Image
            width={400}
            height={300}
            // ImageKit already serves sized, compressed images.
            unoptimized
            src={image.file_url}
            alt={`Product image ${position}`}
            className="w-full h-full object-cover rounded-lg"
          />
          <button
            type="button"
            disabled={busy}
            onClick={onEnhance}
            aria-label={`Enhance image ${position}`}
            className="absolute top-3 right-[56px] p-2 !rounded bg-blue-500 shadow-lg disabled:opacity-50"
          >
            <WandSparkles size={16} />
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onRemove}
            aria-label={`Remove image ${position}`}
            className="absolute top-3 right-3 p-2 !rounded bg-red-600 shadow-lg disabled:opacity-50"
          >
            <X size={16} />
          </button>
        </>
      ) : (
        <>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="sr-only peer"
            id={inputId}
            disabled={busy}
            onChange={handleFileChange}
          />
          <label
            className="absolute top-3 right-3 p-2 !rounded bg-slate-700 shadow-lg cursor-pointer peer-focus-visible:ring-2 peer-focus-visible:ring-blue-400 peer-disabled:opacity-50"
            htmlFor={inputId}
          >
            <span className="sr-only">Upload image {position}</span>
            {uploading ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Pencil size={16} aria-hidden />}
          </label>
          <p className={`text-gray-400 ${small ? "text-xl" : "text-4xl"} font-semibold`}>
            {uploading ? "Uploading…" : size}
          </p>
          {!uploading && (
            <p className={`text-gray-500 ${small ? "text-sm" : "text-lg"} text-center pt-2`}>
              Please choose an image <br />
              according to the expected ratio
            </p>
          )}
        </>
      )}
    </div>
  );
};

export default ImagePlaceHolder;
