import { HydrationBoundary, dehydrate } from "@tanstack/react-query";
import { badgeQueryOptions } from "@/data/badges/badgeQuery";
import { getQueryClient } from "@/lib/tanstack-query";
import { BadgePageLayout } from "./BadgePageLayout";
import { Metadata } from "next";
import { notFound } from "next/navigation";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;

  return {
    title: `Badge #${id}`,
    description: `View details and manage Badge #${id} on Society Protocol.`,
  };
}

export default async function BadgePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { id } = await params;
  const { edit } = await searchParams;

  // The badge is fetched once, here, and handed to the browser under the
  // key useBadge reads, so the browser does not send the same query again.
  const queryClient = getQueryClient();
  // When this fails, error.tsx is shown: only an answer without a badge means
  // that there is none.
  const { badge } = await queryClient.fetchQuery(badgeQueryOptions(id));
  if (!badge) {
    notFound();
  }

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <BadgePageLayout id={id} initiallyEditing={edit === "true"} />
    </HydrationBoundary>
  );
}
