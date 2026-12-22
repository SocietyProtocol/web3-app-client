import { Box } from "@mui/material";
import { Tr } from "./Tr";

export interface CommunityMembersHeaderProps {
  isManager: boolean;
}

export function CommunityMembersHeader({
  isManager,
}: CommunityMembersHeaderProps) {
  return (
    <Tr isManager={isManager} role="row" sx={{ py: 1 }}>
      <Box
        role="columnheader"
        sx={{
          fontSize: (theme) => theme.typography.pxToRem(11),
          fontWeight: 500,
          color: "text.primary",
        }}
      >
        Member
      </Box>
      <Box
        role="columnheader"
        sx={{
          fontSize: (theme) => theme.typography.pxToRem(11),
          fontWeight: 500,
          color: "text.primary",
        }}
      >
        Joined
      </Box>
      {isManager && (
        <Box
          role="columnheader"
          textAlign="right"
          sx={{
            fontSize: (theme) => theme.typography.pxToRem(11),
            fontWeight: 500,
            color: "text.primary",
          }}
        >
          Actions
        </Box>
      )}
    </Tr>
  );
}
