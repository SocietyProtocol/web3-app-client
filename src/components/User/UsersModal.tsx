import {
  Dialog,
  DialogTitle,
  DialogContent,
  IconButton,
  Typography,
  Box,
  Stack,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import { Gallery } from "../Gallery/Gallery";
import { ReactNode, useMemo, useState } from "react";
import { Hex } from "viem";
import { truncateAddress } from "@/utils/string";
import { UserCard } from "./UserCard";
import { SearchBox } from "../Common/SearchBox";
import { FilterSelect, FilterSelectOption } from "../FilterSelect/FilterSelect";
import {
  filterAndSortUsers,
  type UsersModalSortOption,
  type UsersModalUser,
} from "./usersModalUtils";

export type { UsersModalSortOption, UsersModalUser };

const SORT_OPTIONS: FilterSelectOption<UsersModalSortOption>[] = [
  { value: "newest", label: "Newest" },
  { value: "name", label: "Name" },
];

export interface UsersModalProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  users: UsersModalUser[];
  noUsersFoundText?: string;
  highlightYou?: boolean;
  link?: boolean;
  renderUserExtra?: (user: UsersModalProps["users"][number]) => ReactNode;
  /** See UserList: the dialog gets `${testId}-modal`, cards `${testId}-row`. */
  testId?: string;
  /** Shows a search input filtering users by name or address. */
  enableSearch?: boolean;
  /** Shows a sort dropdown (`newest` / `name`). */
  enableSort?: boolean;
  /** Optional custom placeholder for the search input. */
  searchPlaceholder?: string;
  /** Initial sort order when `enableSort` is true. Defaults to `"newest"`. */
  defaultSort?: UsersModalSortOption;
}

export const UsersModal = ({
  open,
  onClose,
  title,
  users,
  noUsersFoundText = "No users found",
  highlightYou = false,
  link = true,
  renderUserExtra,
  testId,
  enableSearch = false,
  enableSort = false,
  searchPlaceholder = "Search by name or address...",
  defaultSort = "newest",
}: UsersModalProps) => {
  const [currentPage, setCurrentPage] = useState(1);
  const [searchQuery, setSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState<UsersModalSortOption>(defaultSort);

  const visibleUsers = useMemo(
    () =>
      enableSearch || enableSort
        ? filterAndSortUsers(users, {
            searchQuery: enableSearch ? searchQuery : undefined,
            sortBy: enableSort ? sortBy : undefined,
          })
        : users,
    [enableSearch, enableSort, searchQuery, sortBy, users],
  );

  const handleClose = () => {
    setCurrentPage(1);
    setSearchQuery("");
    setSortBy(defaultSort);
    onClose();
  };

  const handleSearchChange = (value: string) => {
    setSearchQuery(value);
    setCurrentPage(1);
  };

  const handleSortChange = (value: UsersModalSortOption) => {
    setSortBy(value);
    setCurrentPage(1);
  };

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      aria-labelledby="users-modal-title"
      data-testid={testId && `${testId}-modal`}
    >
      <DialogTitle id="users-modal-title">
        <Typography variant="h6" component="span" sx={{ fontWeight: 700 }}>
          {title}
        </Typography>
        <IconButton
          onClick={handleClose}
          size="small"
          color="primary"
          aria-label="close"
        >
          <CloseIcon />
        </IconButton>
      </DialogTitle>
      <DialogContent>
        <Stack
          spacing={2}
          sx={{
            justifyContent: "space-between",
            width: {
              xs: "auto",
              sm: "fit-content",
            },
            minWidth: {
              xs: "auto",
              sm: 600,
            },
          }}
        >
          {(enableSearch || enableSort) && users.length > 0 && (
            <Box
              sx={{
                display: "flex",
                flexDirection: { xs: "column", sm: "row" },
                alignItems: { xs: "stretch", sm: "center" },
                justifyContent: "space-between",
                gap: 2,
              }}
            >
              {enableSearch && (
                <SearchBox
                  id={testId ? `${testId}-modal-search` : "users-modal-search"}
                  placeholder={searchPlaceholder}
                  value={searchQuery}
                  onChange={handleSearchChange}
                  sx={{
                    flex: 1,
                    minWidth: { xs: "100%", sm: 240 },
                  }}
                />
              )}
              {enableSort && (
                <FilterSelect
                  label="Sort by"
                  value={sortBy}
                  options={SORT_OPTIONS}
                  onChange={handleSortChange}
                  minWidth="auto"
                />
              )}
            </Box>
          )}
          {visibleUsers.length === 0 ? (
            <Box
              sx={{
                display: "flex",
                justifyContent: "center",
                alignItems: "center",
                minHeight: 200,
              }}
            >
              <Typography variant="body1" color="text.primary">
                {noUsersFoundText}
              </Typography>
            </Box>
          ) : (
            <Gallery
              items={visibleUsers}
              renderItem={(user) => (
                <Box
                  sx={{
                    display: "flex",
                    justifyContent: "center",
                  }}
                >
                  <UserCard
                    id={user.id as Hex}
                    name={user.name ?? truncateAddress(user.id as Hex)}
                    bio={user.bio}
                    imageUrl={user.imageUrl}
                    size="small"
                    highlightYou={highlightYou}
                    link={link}
                    testId={testId && `${testId}-row`}
                  >
                    {renderUserExtra?.(user)}
                  </UserCard>
                </Box>
              )}
              columns={{
                xs: 1,
                sm: 2,
                md: 3,
              }}
              rows={{
                xs: 2,
                sm: 3,
              }}
              currentPage={currentPage}
              onPageChange={(page) => setCurrentPage(page)}
            />
          )}
        </Stack>
      </DialogContent>
    </Dialog>
  );
};
