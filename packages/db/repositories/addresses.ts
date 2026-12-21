import { PoolClient } from "pg";
import { query, queryOne, Queryable, withTransaction } from "../index";

export interface Address {
  id: string;
  userId: string;
  label: string;
  fullName: string;
  phoneNumber: string;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  country: string;
  postalCode: string | null;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface AddressInput {
  label: string;
  fullName: string;
  phoneNumber: string;
  line1: string;
  line2?: string;
  city: string;
  state: string;
  country: string;
  postalCode?: string;
  isDefault: boolean;
}

/** Most buyers need a handful of addresses; the cap stops abuse. */
export const MAX_ADDRESSES_PER_USER = 20;

export class AddressLimitError extends Error {
  constructor() {
    super(`A buyer can save at most ${MAX_ADDRESSES_PER_USER} addresses`);
  }
}

const COLUMNS = `
  id, user_id AS "userId", label, full_name AS "fullName",
  phone_number AS "phoneNumber", line1, line2, city, state, country,
  postal_code AS "postalCode", is_default AS "isDefault",
  created_at AS "createdAt", updated_at AS "updatedAt"`;

/**
 * Serialises address changes per buyer, so concurrent requests cannot leave
 * two default addresses or exceed the address limit.
 */
const lockUser = async (client: PoolClient, userId: string) => {
  const row = await queryOne<{ id: string }>(
    "SELECT id FROM users WHERE id = $1 FOR UPDATE",
    [userId],
    client,
  );
  return row !== null;
};

const clearDefault = (client: PoolClient, userId: string) =>
  client.query(
    "UPDATE user_addresses SET is_default = false WHERE user_id = $1 AND is_default",
    [userId],
  );

export const listUserAddresses = (userId: string, db?: Queryable) =>
  query<Address>(
    `SELECT ${COLUMNS} FROM user_addresses WHERE user_id = $1
     ORDER BY is_default DESC, created_at`,
    [userId],
    db,
  );

export const findUserAddress = (id: string, userId: string, db?: Queryable) =>
  queryOne<Address>(
    `SELECT ${COLUMNS} FROM user_addresses WHERE id = $1 AND user_id = $2`,
    [id, userId],
    db,
  );

/** Saves a new address. The first address always becomes the default. */
export const createUserAddress = (userId: string, input: AddressInput) =>
  withTransaction(async (client) => {
    if (!(await lockUser(client, userId))) return null;

    const existing = await queryOne<{ count: number }>(
      "SELECT count(*)::int AS count FROM user_addresses WHERE user_id = $1",
      [userId],
      client,
    );
    const count = existing?.count ?? 0;
    if (count >= MAX_ADDRESSES_PER_USER) throw new AddressLimitError();

    const makeDefault = input.isDefault || count === 0;
    if (makeDefault) await clearDefault(client, userId);

    return queryOne<Address>(
      `INSERT INTO user_addresses (user_id, label, full_name, phone_number, line1,
         line2, city, state, country, postal_code, is_default)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING ${COLUMNS}`,
      [
        userId,
        input.label,
        input.fullName,
        input.phoneNumber,
        input.line1,
        input.line2 ?? null,
        input.city,
        input.state,
        input.country,
        input.postalCode ?? null,
        makeDefault,
      ],
      client,
    );
  });

/**
 * Updates one of the buyer's addresses. Returns null when it does not exist
 * or belongs to someone else. The default flag can only be moved, not
 * removed, so the buyer always keeps a default while they have addresses.
 */
export const updateUserAddress = (id: string, userId: string, input: AddressInput) =>
  withTransaction(async (client) => {
    if (!(await lockUser(client, userId))) return null;
    const current = await findUserAddress(id, userId, client);
    if (!current) return null;

    const makeDefault = input.isDefault || current.isDefault;
    if (makeDefault && !current.isDefault) await clearDefault(client, userId);

    return queryOne<Address>(
      `UPDATE user_addresses SET label = $3, full_name = $4, phone_number = $5,
         line1 = $6, line2 = $7, city = $8, state = $9, country = $10,
         postal_code = $11, is_default = $12
       WHERE id = $1 AND user_id = $2
       RETURNING ${COLUMNS}`,
      [
        id,
        userId,
        input.label,
        input.fullName,
        input.phoneNumber,
        input.line1,
        input.line2 ?? null,
        input.city,
        input.state,
        input.country,
        input.postalCode ?? null,
        makeDefault,
      ],
      client,
    );
  });

/**
 * Deletes one of the buyer's addresses. If it was the default, the most
 * recently added remaining address becomes the default. Returns false when
 * the address does not exist or belongs to someone else.
 */
export const deleteUserAddress = (id: string, userId: string) =>
  withTransaction(async (client) => {
    if (!(await lockUser(client, userId))) return false;

    const deleted = await queryOne<{ isDefault: boolean }>(
      `DELETE FROM user_addresses WHERE id = $1 AND user_id = $2
       RETURNING is_default AS "isDefault"`,
      [id, userId],
      client,
    );
    if (!deleted) return false;

    if (deleted.isDefault) {
      await client.query(
        `UPDATE user_addresses SET is_default = true
         WHERE id = (
           SELECT id FROM user_addresses WHERE user_id = $1
           ORDER BY created_at DESC, id DESC LIMIT 1
         )`,
        [userId],
      );
    }
    return true;
  });
