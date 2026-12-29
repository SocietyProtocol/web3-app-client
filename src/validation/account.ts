import { z } from "zod";
import { readImageDataUri } from "./uploadImage";

/** Why an avatar sent as a data URI is refused, if it is. */
function refusal(value: string | null | undefined) {
  if (!value?.startsWith("data:image/")) return undefined;
  const image = readImageDataUri(value);
  return image.ok ? undefined : image.reason;
}

export const accountValidationSchema = z.object({
  name: z.string().max(100, "Name must be 100 characters or less").optional(),
  bio: z.string().max(500, "Bio must be 500 characters or less").optional(),
  imageUrl: z
    .string()
    .nullable()
    .optional()
    .refine(
      (value) => {
        if (!value) return true;
        if (value.startsWith("ipfs://")) return true;
        if (value.startsWith("https://") || value.startsWith("http://")) {
          return value.includes("/ipfs/");
        }
        return value.startsWith("data:image/");
      },
      { message: "Avatar must be a valid image" },
    )
    .refine((value) => refusal(value) !== "type", {
      message: "Avatar must be a JPEG, PNG, WebP, or GIF image",
    })
    .refine((value) => refusal(value) !== "size", {
      message: "Avatar size must not exceed 2MB",
    }),
});

export type AccountData = z.infer<typeof accountValidationSchema>;
