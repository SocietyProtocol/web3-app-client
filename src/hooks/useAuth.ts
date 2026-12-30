import { uploadMessage, type UploadRoute } from "@/lib/upload-message";
import { useCallback } from "react";
import { useAccount, useSignMessage } from "wagmi";

export interface AuthPayload {
  address: string;
  message: string;
  signature: `0x${string}`;
  timestamp: number;
}

/**
 * Hook for generating the authentication payload of one upload. `body` is the
 * request body exactly as it will be sent.
 */
export function useAuth() {
  const { address } = useAccount();
  const { signMessageAsync } = useSignMessage();

  const generateAuthPayload = useCallback(
    async (route: UploadRoute, body: string): Promise<AuthPayload> => {
      if (!address) {
        throw new Error("Wallet not connected");
      }

      const timestamp = Date.now();
      const message = await uploadMessage({
        host: window.location.host,
        route,
        body,
        address,
        timestamp,
      });

      const signature = await signMessageAsync({ message });

      return {
        address,
        message,
        signature,
        timestamp,
      };
    },
    [address, signMessageAsync],
  );

  return { generateAuthPayload, address };
}
