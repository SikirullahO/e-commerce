import { queryOne, Queryable } from "../index";

export interface Admin {
  id: string;
  name: string;
  email: string;
  lastLoginAt: Date | null;
  createdAt: Date;
}

const COLUMNS = `id, name, email, last_login_at AS "lastLoginAt", created_at AS "createdAt"`;

/** Only active admins can sign in or use a session. */
export const findActiveAdminById = (id: string, db?: Queryable) =>
  queryOne<Admin>(`SELECT ${COLUMNS} FROM admins WHERE id = $1 AND is_active`, [id], db);

export const findActiveAdminCredentialsByEmail = (email: string, db?: Queryable) =>
  queryOne<{ id: string; name: string; email: string; passwordHash: string }>(
    `SELECT id, name, email, password_hash AS "passwordHash"
     FROM admins WHERE email = $1 AND is_active`,
    [email],
    db,
  );

export const recordAdminLogin = async (id: string, db?: Queryable) => {
  await queryOne("UPDATE admins SET last_login_at = now() WHERE id = $1 RETURNING id", [id], db);
};
