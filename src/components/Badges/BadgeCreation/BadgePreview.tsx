import { Box, Typography } from "@mui/material";
import { BadgeCard } from "../BadgeCard";
import { useAccount } from "wagmi";
import { useUserQuery } from "@/data/users/useUserQuery";

interface BadgePreviewProps {
  name?: string;
  imageUrl?: string | null;
  isOfficial?: boolean;
  isCommunity?: boolean;
}

export const BadgePreview = ({
  name,
  imageUrl,
  isOfficial,
  isCommunity,
}: BadgePreviewProps) => {
  const { address } = useAccount();
  const { data: user } = useUserQuery(address);

  const createdBy = address
    ? {
        id: address.toLowerCase(),
        name: user?.name ?? null,
        bio: user?.bio ?? null,
        imageUrl: user?.imageUrl ?? null,
      }
    : undefined;

  return (
    <Box>
      <Typography
        sx={{
          fontSize: "1rem",
          fontWeight: 400,
          color: "text.primary",
          mb: 3,
        }}
      >
        Preview
      </Typography>

      <BadgeCard
        id="(Preview)"
        name={name || "Untitled Badge"}
        imageUrl={imageUrl || undefined}
        isOfficial={isOfficial}
        isCommunity={isCommunity}
        createdBy={createdBy}
        readonly
      />
    </Box>
  );
};
