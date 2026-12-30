"use client";

import { Button } from "@mui/material";
import { ErrorDisplay } from "./ErrorDisplay";

/**
 * For error.tsx of a page that loads its data on the server. The server answers
 * with status 500, so nobody takes the page for one that does not exist.
 * Its error message does not reach the browser, hence a text of our own.
 */
export const PageLoadError = ({ retry }: { retry: () => void }) => (
  <ErrorDisplay
    error={new Error("This page could not be loaded. Please try again.")}
    action={
      <Button onClick={() => retry()} variant="contained">
        Retry
      </Button>
    }
  />
);
