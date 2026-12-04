export class UserFacingError extends Error {}

export function userErrorMessage(error, fallback) {
  return error instanceof UserFacingError ? error.message : fallback;
}
