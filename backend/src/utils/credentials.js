// Values that have been published in this repository. They must never work
// again, whatever is stored in the database or the environment.
export const PUBLISHED_PASSWORDS = new Set(["ams", "Amutha@123"]);
const PUBLISHED_SECRETS = new Set([
  "amutha-surabi-secret-key-2026",
  "change_this_to_a_long_random_secret",
]);

export const MIN_ADMIN_PASSWORD_LENGTH = 12;
export const MIN_JWT_SECRET_LENGTH = 32;

export function isPublishedPassword(password) {
  return PUBLISHED_PASSWORDS.has(password);
}

// Throws instead of falling back to a default. Only admin routes call this,
// so the customer menu keeps working when the secret is missing.
export function getJwtSecret() {
  const secret = process.env.JWT_SECRET || "";
  if (secret.length < MIN_JWT_SECRET_LENGTH || PUBLISHED_SECRETS.has(secret)) {
    console.error(`JWT_SECRET must be set to a private value of at least ${MIN_JWT_SECRET_LENGTH} characters`);
    const error = new Error("Admin login is not configured");
    error.status = 503;
    throw error;
  }
  return secret;
}

// Returns the admin account from the environment, or null if it is not usable.
export function getConfiguredAdmin() {
  const username = process.env.ADMIN_USERNAME || "ams";
  const password = process.env.ADMIN_PASSWORD || "";
  if (password.length < MIN_ADMIN_PASSWORD_LENGTH || isPublishedPassword(password)) return null;
  return { username, password };
}
