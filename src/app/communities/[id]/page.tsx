import { HydrationBoundary, dehydrate } from "@tanstack/react-query";
import { communityQueryOptions } from "@/data/communities/communityQuery";
import { getQueryClient } from "@/lib/tanstack-query";
import { Page } from "@/components/Page/Page";
import { Metadata } from "next";
import { Box } from "@mui/material";
import { notFound } from "next/navigation";
import { CommunityDetailsPage } from "@/components/Communities/CommunityDetails/CommunityDetailsPage";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;

  return {
    title: `Community #${id}`,
    description: `View details for Community #${id} on Society Protocol.`,
  };
}

export default async function CommunityPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  // The community is fetched once, here, and handed to the browser under
  // the key useCommunity reads, so the browser does not send it again.
  const queryClient = getQueryClient();
  let communityExists = false;
  try {
    const data = await queryClient.fetchQuery(communityQueryOptions(id));
    communityExists = !!data?.community;
  } catch (error) {
    console.error("Error fetching community", {
      communityId: id,
      error,
    });
  }

  if (!communityExists) {
    notFound();
  }

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <Page backButton defaultBackPath="/communities">
        <Box
          sx={{
            py: 3,
          }}
        >
          <CommunityDetailsPage id={id} />
        </Box>
      </Page>
    </HydrationBoundary>
  );
}
