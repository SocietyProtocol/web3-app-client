"use client";

import { BadgeCard } from "./BadgeCard";
import { useMemo, useEffect, useRef, useState } from "react";
import { useLoadingBar } from "react-top-loading-bar";
import { Stack, Box, Tabs, Tab, Typography, Button } from "@mui/material";
import { useAccount } from "wagmi";
import { FilterSelect } from "../FilterSelect/FilterSelect";
import {
  BadgeSortOption,
  CreatedByOption,
  TabOption,
} from "../../data/badges/types";
import { useBadges } from "@/data/badges/useBadges";
import { filterOptions, sortOptions } from "../../data/badges/consts";
import { createdByAddressText, sortBadgesById } from "@/data/badges/utils";
import { addressParser } from "@/lib/nuqs";
import { ErrorDisplay } from "../ErrorBoundary/ErrorDisplay";
import { SearchBox } from "@/components/Common/SearchBox";
import { BadgeCategoryFilter } from "./BadgeCategoryFilter";

export const Badges = () => {
  const { address: userAddress } = useAccount();

  const {
    data,
    options,
    isFetching,
    isLoading,
    isError,
    error,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    activeTab,
    searchQuery,
    createdBy,
    createdByAddress,
    orderBy,
    categories,
    setSearchQuery,
    setActiveTab,
    setCreatedBy,
    setCreatedByAddress,
    setSortBy,
    setCategories,
  } = useBadges();

  const { start, complete } = useLoadingBar();

  // Control loading bar for non-initial loads
  useEffect(() => {
    if (isFetching) {
      start("continuous");
    } else {
      complete();
    }
  }, [complete, isFetching, start]);

  const allBadges = useMemo(() => {
    const flatBadges = data?.pages.flatMap((page) => page.badges) || [];
    if (orderBy !== BadgeSortOption.Id) return flatBadges;
    return sortBadgesById(flatBadges, options.orderDirection);
  }, [data, orderBy, options.orderDirection]);

  // Intersection Observer for infinite scroll
  const observerTarget = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && hasNextPage && !isFetchingNextPage) {
          fetchNextPage();
        }
      },
      { threshold: 0.1, rootMargin: "200px" },
    );

    const currentTarget = observerTarget.current;
    if (currentTarget) {
      observer.observe(currentTarget);
    }

    return () => {
      if (currentTarget) {
        observer.unobserve(currentTarget);
      }
    };
  }, [fetchNextPage, hasNextPage, isFetchingNextPage]);

  // The page address holds only a whole address; the text typed so far
  // is kept here so the field does not drop each key.
  const [typedCreatedByAddress, setTypedCreatedByAddress] = useState(
    createdByAddress ?? "",
  );

  const onCreatedByAddressChange = (value: string) => {
    setTypedCreatedByAddress(value);
    setCreatedByAddress(addressParser.parse(value));
  };

  return (
    <>
      <Stack spacing={3} width="100%" marginTop={3}>
        {/* Tabs */}
        <Tabs
          value={activeTab}
          onChange={(_, value) => setActiveTab(value)}
          variant="fullWidth"
          sx={{
            borderBottom: 1,
            borderColor: "divider",
          }}
        >
          <Tab label="All" value={TabOption.All} />
          <Tab
            label="Managed by me"
            value={TabOption.Managed}
            disabled={!userAddress}
          />
          <Tab
            label="My badges"
            value={TabOption.MyBadges}
            disabled={!userAddress}
          />
        </Tabs>

        {/* Controls */}
        <Box
          sx={{
            display: "flex",
            flexDirection: { xs: "column", lg: "row" },
            gap: 2,
            justifyContent: "space-between",
            alignItems: { xs: "stretch", lg: "center" },
          }}
        >
          <Box
            sx={{
              display: "flex",
              flexDirection: { xs: "column", md: "row" },
              gap: { xs: 1.5, lg: 2 },
              flex: 1,
              minWidth: 0,
              alignItems: { xs: "stretch", md: "center" },
            }}
          >
            {/* Search */}
            <SearchBox
              id="badges-search-input"
              placeholder="Search by name or address..."
              value={searchQuery}
              onChange={setSearchQuery}
              sx={{
                flex: { xs: 1, lg: "1 1 200px" },
                minWidth: { xs: "100%", md: 200, lg: 180 },
                maxWidth: { lg: 260 },
              }}
            />
            {/* Category toggles */}
            <BadgeCategoryFilter
              value={categories}
              onChange={setCategories}
            />
          </Box>

          <Stack
            direction={{
              xs: "column",
              sm: "row",
            }}
            spacing={2}
            sx={{ flexShrink: 0, mt: { xs: 1, lg: 0 } }}
          >
            {/* Sort */}
            <FilterSelect
              label="Sort by"
              value={orderBy}
              options={sortOptions}
              onChange={setSortBy}
              minWidth="auto"
            />

            {/* Filter */}
            <FilterSelect
              label="Created by"
              value={createdBy}
              options={filterOptions}
              minWidth="auto"
              onChange={(value) => {
                setCreatedBy(value);
                if (value !== CreatedByOption.Address) {
                  setTypedCreatedByAddress("");
                  setCreatedByAddress(null);
                }
              }}
              customOption={CreatedByOption.Address}
              customInputValue={createdByAddressText(
                typedCreatedByAddress,
                createdByAddress,
              )}
              onCustomInputChange={onCreatedByAddressChange}
              customInputPlaceholder="0x..."
            />
          </Stack>
        </Box>

        {/* Badge Grid */}
        <Box
          data-testid="badges-grid"
          sx={{
            display: "grid",
            gridTemplateColumns:
              "repeat(auto-fill, minmax(min(100%, 240px), 1fr))",
            gap: 2,
            width: "100%",
          }}
        >
          {isError ? (
            <ErrorDisplay
              error={error}
              action={
                <Button onClick={() => refetch()} variant="contained">
                  Retry
                </Button>
              }
            />
          ) : isLoading ? (
            Array.from({ length: 12 }).map((_, index) => (
              <BadgeCard key={`skeleton-${index}`} loading />
            ))
          ) : allBadges.length === 0 ? (
            <Box
              sx={{
                gridColumn: "1 / -1",
                display: "flex",
                justifyContent: "center",
                alignItems: "center",
                minHeight: 200,
              }}
            >
              <Typography variant="body1" color="text.primary">
                No badges found
              </Typography>
            </Box>
          ) : (
            allBadges.map((badge) => <BadgeCard key={badge.id} {...badge} />)
          )}
        </Box>

        {/* Intersection observer target for infinite scroll */}
        <Box ref={observerTarget} sx={{ height: 20, width: "100%" }} />

        {/* Loading more indicator */}
        {isFetchingNextPage && (
          <Box sx={{ display: "flex", justifyContent: "center", py: 2 }}>
            <Typography variant="body2" color="text.secondary">
              Loading more badges...
            </Typography>
          </Box>
        )}
      </Stack>
    </>
  );
};
