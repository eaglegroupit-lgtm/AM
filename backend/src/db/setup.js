// Prepares the database: creates missing tables and columns, and fills an
// empty database with the default menu. Run by hand, never by the web server:
//   DATABASE_URL=... npm run db:setup
//
// To replace the admin password with ADMIN_PASSWORD (for example if it is lost):
//   DATABASE_URL=... ADMIN_PASSWORD=... npm run admin:password
import { getPool, seedDefaults, setAdminPassword } from "./db.js";

try {
  if (process.argv.includes("--admin-password")) {
    console.log(`Password replaced for admin "${await setAdminPassword()}".`);
  } else {
    await seedDefaults();
    console.log("Database is ready.");
  }
  await getPool().end();
} catch (error) {
  console.error("Database setup failed:", error.message);
  process.exit(1);
}
