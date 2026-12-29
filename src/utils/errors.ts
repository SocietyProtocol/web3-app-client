import { ResponseError } from "@/errors/ResponseError";
import {
  ValidationError,
  ValidationErrorDetails,
} from "@/errors/ValidationError";
import {
  Abi,
  Address,
  BaseError,
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  getContractError,
} from "viem";

/**
 * Represents the result of parsing an error
 */
export interface ParsedError {
  message: string;
  validationErrors?: ValidationErrorDetails;
}

/**
 * Contract error messages mapping
 */
const CONTRACT_ERROR_MESSAGES: Record<string, string> = {
  AccessControlBadConfirmation: "Access control confirmation failed",
  AccessControlUnauthorizedAccount: "Unauthorized account",
  AddressEmptyCode: "Address does not contain code",
  AlreadyInvited: "User has already been invited",
  BadgeDoesNotExist: "Badge does not exist",
  BurnDeniedByHook: "Burn operation denied by hook",
  BurnNotAuthorized: "You are not authorized to burn this badge",
  CircularInvitation: "Circular invitation is not allowed",
  ERC1155InsufficientBalance: "User does not hold this badge",
  ERC1155InvalidApprover: "Invalid approver",
  ERC1155InvalidArrayLength: "Array length mismatch",
  ERC1155InvalidOperator: "Invalid operator",
  ERC1155InvalidReceiver: "Invalid receiver",
  ERC1155InvalidSender: "Invalid sender",
  ERC1155MissingApprovalForAll: "Missing approval for all",
  ERC1967InvalidImplementation: "Invalid implementation",
  ERC1967NonPayable: "Non-payable function",
  FailedCall: "Call failed",
  InvalidAddress: "Invalid address",
  InvalidInitialization: "Invalid initialization",
  InvalidSignature: "Invalid signature",
  MintDeniedByHook: "Mint operation denied by hook",
  MintNotAuthorized: "You are not authorized to mint this badge",
  NonceAlreadyUsed: "Invitation has already been used",
  NotInitializing: "Contract is not initializing",
  NotProfileOwner: "You are not the profile owner",
  ProfileAlreadyExists: "Profile already exists",
  ProfileMustBeUnique: "Profile badge must be unique",
  SelfInvitation: "Cannot invite yourself",
  SignatureExpired: "Signature has expired",
  StringsInsufficientHexLength: "Insufficient hex length",
  TransferDeniedByHook: "Transfer operation denied by hook",
  TransferNotAuthorized: "You are not authorized to transfer this badge",
  UUPSUnauthorizedCallContext: "Unauthorized call context",
  UUPSUnsupportedProxiableUUID: "Unsupported proxiable UUID",
  Unauthorized: "Unauthorized action",
  // ERC20 errors
  ERC20InsufficientBalance: "Insufficient token balance",
  ERC20InvalidSender: "Invalid sender address",
  ERC20InvalidReceiver: "Invalid receiver address",
  ERC20InsufficientAllowance: "Insufficient token allowance",
  ERC20InvalidApprover: "Invalid approver address",
  ERC20InvalidSpender: "Invalid spender address",

  // SocietyVIPManager specific errors
  InsufficientAmount: "Insufficient amount provided",
  InvalidBadgeId: "Invalid badge ID",
  InvalidTier: "Invalid VIP tier",
  CannotDowngradeTier: "Cannot downgrade to the same or a lower tier",
  ExpiredLockMustBeUnlockedFirst: "Claim your expired lock before locking again",
  LockAlreadyActive: "You already have an active lock",
  OwnableInvalidOwner: "Invalid owner address",
  OwnableUnauthorizedAccount: "Unauthorized account",
  SafeERC20FailedOperation: "ERC20 operation failed",
  LockDurationTooShort: "Lock duration is too short",
  LockDurationTooLong: "Lock duration is too long",
  LockStillActive: "Lock is still active",
  NoTokensLocked: "No tokens are currently locked",
};

/**
 * Gets the validation error message for a specific field
 *
 * @param error - The unknown error to extract the field error from
 * @param field - The field name to get the error message for
 * @returns The error message for the specified field, or undefined if not found
 */
export function getFieldError(
  error: unknown,
  field: string,
): string | undefined {
  if (error instanceof ValidationError) {
    return error.details?.[field]?.[0];
  }
  return undefined;
}

/**
 * Parses an unknown error into a user-friendly message
 *
 * @param error - The unknown error to parse
 * @param defaultMessage - The default message to return if no specific message is found
 * @returns The parsed error message
 */
export function parseErrorMessage(
  error: unknown,
  defaultMessage = "An unexpected error occurred",
): string {
  // Check for contract error in error.cause.data.errorName
  if (
    typeof error === "object" &&
    error !== null &&
    "cause" in error &&
    typeof error.cause === "object" &&
    error.cause !== null &&
    "data" in error.cause &&
    typeof error.cause.data === "object" &&
    error.cause.data !== null &&
    "errorName" in error.cause.data &&
    typeof error.cause.data.errorName === "string"
  ) {
    const errorName = error.cause.data.errorName;
    const contractMessage = CONTRACT_ERROR_MESSAGES[errorName];
    if (contractMessage) {
      return contractMessage;
    }
  }

  if (error instanceof ValidationError) {
    return error.message;
  } else if (
    error instanceof ContractFunctionExecutionError &&
    error.cause instanceof ContractFunctionRevertedError
  ) {
    return defaultMessage; // Avoid showing raw revert reasons which can be technical and confusing
  } else if (error instanceof BaseError) {
    return error.shortMessage;
  } else if (
    error instanceof SyntaxError &&
    error.message === "Unexpected end of JSON input"
  ) {
    return "Server error";
  } else if (error instanceof Error) {
    return error.message;
  } else if (
    typeof error === "object" &&
    error !== null &&
    "message" in error
  ) {
    return (error as { message: string }).message;
  } else if (typeof error === "string") {
    return error;
  }

  return defaultMessage;
}

/**
 * Names the contract error in a failure that only carries the raw revert data.
 *
 * wagmi's wait for a receipt replays a reverted transaction without an ABI,
 * so its error reads "custom error 0x...". Decoding that data with the ABI of
 * the call that was sent gives the error parseErrorMessage maps to the app's
 * wording. Any other error, or data the ABI does not know, is returned as is.
 */
export function withDecodedRevert(
  error: unknown,
  call: {
    abi: readonly unknown[];
    functionName: string;
    args?: readonly unknown[];
    address?: Address;
  },
): unknown {
  if (!(error instanceof BaseError)) return error;
  const contractError = getContractError(error, {
    abi: call.abi as Abi,
    functionName: call.functionName,
    args: call.args,
    address: call.address,
  });
  return contractError.cause instanceof ContractFunctionRevertedError &&
    contractError.cause.data
    ? contractError
    : error;
}

/**
 * Throws appropriate ResponseError or ValidationError based on the response status
 *
 * @param response
 */
export async function throwResponseError(response: Response): Promise<never> {
  if (response.status === 429) {
    const errorData = await response.json();

    throw new ResponseError(
      `Rate limit exceeded. Please try again at ${new Date(
        errorData.resetTime,
      ).toLocaleTimeString()}`,
      429,
      response.statusText,
      errorData,
    );
  }

  if (response.status === 401) {
    const errorData = await response.json();
    throw new ResponseError(
      errorData.error || "Authentication failed.",
      401,
      response.statusText,
      errorData,
    );
  }

  if (response.status === 400 || response.status === 413) {
    const errorData = await response.json();
    if (errorData?.details) {
      throw new ValidationError("Validation failed", errorData.details);
    } else {
      throw new ResponseError(
        errorData.error || "Bad request.",
        response.status,
        response.statusText,
        errorData,
      );
    }
  }

  if (response.status >= 500) {
    throw new ResponseError(
      "Server error occurred. Please try again later.",
      response.status,
      response.statusText,
      await response.text(),
    );
  }

  throw new Error("Unknown error occurred", {
    cause: await response.text(),
  });
}
