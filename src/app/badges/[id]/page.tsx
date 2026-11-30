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
  let badgeExists = false;
  try {
    const data = await queryClient.fetchQuery(badgeQueryOptions(id));
    badgeExists = !!data?.badge;
  } catch (error) {
    console.error("Error prefetching badge:", error);
  }

  if (!badgeExists) {
    notFound();
  }

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <BadgePageLayout id={id} initiallyEditing={edit === "true"} />
    </HydrationBoundary>
  );
}
