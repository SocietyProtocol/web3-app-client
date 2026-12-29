import { UserQuery } from "../../../.graphclient";
import { hydrateMetadata } from "@/lib/graph-response";

type User = UserQuery["user"];

/** The profile as it was written to the metadata file. */
export interface SavedProfile {
  name?: string | null;
  bio?: string | null;
  imageUrl?: string | null;
}

export interface SavedProfileEntry {
  saved: SavedProfile;
  /** The metadata shown before the save. */
  before?: SavedProfile | null;
  /** Whether the subgraph is still being asked for the saved metadata. */
  waiting: boolean;
}

/** The last profile saved on this page for each address, in lower case. */
const savedProfiles = new Map<string, SavedProfileEntry>();

export const rememberSavedProfile = (
  address: string,
  entry: SavedProfileEntry,
) => savedProfiles.set(address.toLowerCase(), entry);

/** The user as the User query answers once the subgraph has the saved file. */
const withSavedProfile = (user: User, saved: SavedProfile): User =>
  user &&
  hydrateMetadata({
    ...user,
    name: null,
    bio: null,
    imageUrl: null,
    metadata: {
      name: saved.name ?? null,
      bio: saved.bio || null,
      imageUrl: saved.imageUrl || null,
    },
  });

const sameText = (a: SavedProfile, b: SavedProfile) =>
  (a.name || null) === (b.name || null) && (a.bio || null) === (b.bio || null);

const samePicture = (a: SavedProfile, b: SavedProfile) =>
  (a.imageUrl || null) === (b.imageUrl || null);

// The User query does not name the metadata file, so its content has to tell.
export const hasSavedProfile = (
  user: User,
  { saved, before }: SavedProfileEntry,
) => {
  const metadata = user?.metadata;
  if (!metadata) return false;
  if (!sameText(metadata, saved)) return false;
  if (samePicture(metadata, saved)) return true;
  // /api/graphql may fill in a picture where the file has none. The metadata
  // from before the save looks the same when only the picture was removed.
  return (
    !saved.imageUrl &&
    !(before && sameText(metadata, before) && samePicture(metadata, before))
  );
};

/**
 * Puts the profile saved on this page into an answer of the User query that
 * does not have it yet, whoever asked for that answer.
 */
export const keepSavedProfile = (address: string, user: User): User => {
  const entry = savedProfiles.get(address.toLowerCase());
  if (!user || !entry) return user;
  const isLate =
    !user.metadata || (entry.waiting && !hasSavedProfile(user, entry));
  return isLate ? withSavedProfile(user, entry.saved) : user;
};
