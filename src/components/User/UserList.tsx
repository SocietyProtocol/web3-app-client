"use client";

import { Skeleton, SxProps, Theme } from "@mui/material";
import { truncateAddress } from "@/utils/string";
import { Hex } from "viem";
import { UserCard } from "../User/UserCard";
import { UsersModal, type UsersModalSortOption } from "./UsersModal";
import { ReactNode, useState } from "react";
import { User } from "../../../.graphclient";
import { mergeSx } from "@/utils/sx";
import { CardRow } from "../Cards/CardRow";

export interface UserListProps {
  users: Array<
    Pick<User, "id" | "name" | "imageUrl" | "bio"> & {
      createdAt?: number | string | null;
    }
  >;
  loading?: boolean;
  title: ReactNode;
  modalTitle?: ReactNode;
  noUsersFoundText?: string;
  viewAllButtonText?: string;
  andMoreText?: string;
  sx?: SxProps<Theme>;
  /** Extra content under each user card, e.g. a badge count. */
  renderUserExtra?: (user: UserListProps["users"][number]) => ReactNode;
  /**
   * For browser tests: data-testid of the section. Each user card gets
   * `${testId}-row` plus data-address, and the "view all" dialog
   * `${testId}-modal`.
   */
  testId?: string;
  /** Shows a search input inside the View All modal. */
  enableSearch?: boolean;
  /** Shows a sort dropdown (`newest` / `name`) inside the View All modal. */
  enableSort?: boolean;
  /** Optional custom placeholder for the search input inside the View All modal. */
  searchPlaceholder?: string;
  /** Initial sort order inside the View All modal when `enableSort` is true. */
  defaultSort?: UsersModalSortOption;
}

export const UserList = ({
  users,
  loading = false,
  title = "Users",
  modalTitle = title,
  noUsersFoundText = "No users found",
  viewAllButtonText = "View All Users",
  andMoreText = "And {count} more...",
  sx,
  renderUserExtra,
  testId,
  enableSearch,
  enableSort,
  searchPlaceholder,
  defaultSort,
}: UserListProps) => {
  const [isModalOpen, setIsModalOpen] = useState(false);

  const handleOpenModal = () => {
    setIsModalOpen(true);
  };

  const handleCloseModal = () => {
    setIsModalOpen(false);
  };

  return (
    <>
      <CardRow
        sx={mergeSx(
          {
            width: "100%",
          },
          sx,
        )}
        title={
          <>
            {title} (
            {loading ? (
              <Skeleton
                variant="text"
                width={20}
                sx={{ display: "inline-block" }}
              />
            ) : (
              users.length
            )}
            )
          </>
        }
        loading={loading}
        testId={testId}
        items={users}
        minItemWidth={140}
        renderItem={({ loading, ...user }) => (
          <UserCard
            id={user.id as Hex}
            name={user.name ?? truncateAddress(user.id as Hex)}
            bio={user.bio}
            imageUrl={user.imageUrl}
            loading={loading}
            size="small"
            highlightYou
            link
            testId={testId && `${testId}-row`}
          >
            {!loading && renderUserExtra?.(user)}
          </UserCard>
        )}
        andMoreText={andMoreText}
        noneFoundText={noUsersFoundText}
        viewAllText={viewAllButtonText}
        viewAllOnClick={handleOpenModal}
      />

      <UsersModal
        title={modalTitle}
        open={isModalOpen}
        onClose={handleCloseModal}
        users={users}
        noUsersFoundText={noUsersFoundText}
        highlightYou
        link
        renderUserExtra={renderUserExtra}
        testId={testId}
        enableSearch={enableSearch}
        enableSort={enableSort}
        searchPlaceholder={searchPlaceholder}
        defaultSort={defaultSort}
      />
    </>
  );
};
