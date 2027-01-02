import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { query } from "../db/db.js";
import { requireAuth } from "../middleware/auth.js";
import { getConfiguredAdmin, getJwtSecret, isPublishedPassword, PUBLISHED_PASSWORDS } from "../utils/credentials.js";

const router = Router();

const hasPublishedPassword = (admin) =>
  [...PUBLISHED_PASSWORDS].some((password) => bcrypt.compareSync(password, admin.password_hash));

router.post("/login", async (req, res, next) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: "Username and password are required" });
    }

    const secret = getJwtSecret();

    if (typeof username !== "string" || typeof password !== "string" || isPublishedPassword(password)) {
      return res.status(401).json({ error: "Invalid username or password" });
    }

    let admin = (await query("SELECT * FROM admins WHERE username = $1", [username])).rows[0];

    // First login with the private ADMIN_PASSWORD: create the account, or
    // replace a password that was published in this repository. A password
    // chosen by the admin is never overwritten here.
    const configured = getConfiguredAdmin();
    if (
      configured &&
      username === configured.username &&
      password === configured.password &&
      (!admin || hasPublishedPassword(admin))
    ) {
      admin = (
        await query(
          `INSERT INTO admins (username, password_hash)
           VALUES ($1, $2)
           ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash
           RETURNING *`,
          [username, bcrypt.hashSync(password, 10)]
        )
      ).rows[0];
    }

    if (!admin || !bcrypt.compareSync(password, admin.password_hash)) {
      return res.status(401).json({ error: "Invalid username or password" });
    }

    const token = jwt.sign({ id: admin.id, username: admin.username }, secret, { expiresIn: "12h" });

    res.json({ token, username: admin.username });
  } catch (error) {
    next(error);
  }
});

router.get("/me", requireAuth, (req, res) => {
  res.json({ username: req.admin.username });
});

router.post("/change-password", requireAuth, async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword || newPassword.length < 6) {
      return res.status(400).json({ error: "New password must be at least 6 characters" });
    }
    if (isPublishedPassword(newPassword)) {
      return res.status(400).json({ error: "Choose a different password: this one is publicly known" });
    }

    const admin = (await query("SELECT * FROM admins WHERE id = $1", [req.admin.id])).rows[0];
    if (!admin || !bcrypt.compareSync(currentPassword, admin.password_hash)) {
      return res.status(401).json({ error: "Current password is incorrect" });
    }

    const hash = bcrypt.hashSync(newPassword, 10);
    await query("UPDATE admins SET password_hash = $1 WHERE id = $2", [hash, admin.id]);
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

export default router;
