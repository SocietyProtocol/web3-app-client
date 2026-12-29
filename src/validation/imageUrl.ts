import z from "zod";
import { readImageDataUri, UPLOAD_IMAGE_MESSAGE } from "./uploadImage";

export const imageUrlSchema = z.custom<string | null>(
  (val) => {
    // Allow null values
    if (val === null) return true;

    if (typeof val !== "string") return false;

    // Allow empty string
    if (!val) return true;

    if (val.startsWith("ipfs://")) return true;
    if (val.startsWith("https://") || val.startsWith("http://")) {
      return val.includes("/ipfs/");
    }

    // A picture from the file picker
    return readImageDataUri(val).ok;
  },
  { message: UPLOAD_IMAGE_MESSAGE },
);
