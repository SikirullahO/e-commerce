import { CookieOptions, Response } from "express";
import type { Role } from "@packages/middleware/types";

const ACCESS_TOKEN_MAX_AGE_MS = 15 * 60 * 1000;
const REFRESH_TOKEN_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export const AUTH_COOKIES: Record<Role, { access: string; refresh: string }> = {
  user: { access: "access_token", refresh: "refresh_token" },
  seller: { access: "seller_access_token", refresh: "seller_refresh_token" },
  admin: { access: "admin_access_token", refresh: "admin_refresh_token" },
};

const baseCookieOptions: CookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "none",
  path: "/",
};

export const setCookie = (
  res: Response,
  name: string,
  value: string,
  maxAge = REFRESH_TOKEN_MAX_AGE_MS,
) => {
  res.cookie(name, value, { ...baseCookieOptions, maxAge });
};

export const setAuthCookies = (
  res: Response,
  role: Role,
  tokens: { accessToken: string; refreshToken?: string },
) => {
  const names = AUTH_COOKIES[role];
  setCookie(res, names.access, tokens.accessToken, ACCESS_TOKEN_MAX_AGE_MS);
  if (tokens.refreshToken) {
    setCookie(res, names.refresh, tokens.refreshToken, REFRESH_TOKEN_MAX_AGE_MS);
  }
};

export const clearAuthCookies = (res: Response, role: Role) => {
  const names = AUTH_COOKIES[role];
  res.clearCookie(names.access, baseCookieOptions);
  res.clearCookie(names.refresh, baseCookieOptions);
};
