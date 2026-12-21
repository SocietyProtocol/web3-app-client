/**
 * Query keys of the auction data. The full auction (Auction document) and
 * its status (AuctionStatus document, four fields) are different shapes, so
 * they must never share a key: the server seeds and dehydrates them under
 * these same keys for the hooks to pick up.
 */
export const auctionQueryKey = (auctionId?: number) =>
  ["auction", auctionId] as const;

export const auctionStatusQueryKey = (auctionId?: number) =>
  ["auctionStatus", auctionId] as const;
