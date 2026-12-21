import { NextFunction, Request, Response } from "express";
import {
  AuthError,
  NotFoundError,
  ValidationError,
} from "@packages/error-handler";
import {
  AddressLimitError,
  createUserAddress,
  deleteUserAddress,
  listUserAddresses,
  updateUserAddress,
} from "@packages/db/repositories/addresses";
import { isUuid } from "@packages/utils/ids";
import { parseAddressInput } from "../utils/address.validation";

const requireUserId = (req: Request): string => {
  if (!req.user) throw new AuthError();
  return req.user.id;
};

const requireAddressId = (value: unknown): string => {
  if (!isUuid(value)) throw new NotFoundError("Address not found.");
  return value;
};

export const listAddresses = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const addresses = await listUserAddresses(requireUserId(req));
    return res.status(200).json({ success: true, addresses });
  } catch (error) {
    return next(error);
  }
};

export const addAddress = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = requireUserId(req);
    const address = await createUserAddress(userId, parseAddressInput(req.body));
    if (!address) throw new AuthError("Account not found.");
    return res.status(201).json({ success: true, address });
  } catch (error) {
    if (error instanceof AddressLimitError) {
      return next(new ValidationError(error.message));
    }
    return next(error);
  }
};

export const editAddress = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = requireUserId(req);
    const id = requireAddressId(req.params.addressId);
    const address = await updateUserAddress(id, userId, parseAddressInput(req.body));
    if (!address) throw new NotFoundError("Address not found.");
    return res.status(200).json({ success: true, address });
  } catch (error) {
    return next(error);
  }
};

export const removeAddress = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = requireUserId(req);
    const id = requireAddressId(req.params.addressId);
    if (!(await deleteUserAddress(id, userId))) {
      throw new NotFoundError("Address not found.");
    }
    return res.status(200).json({ success: true });
  } catch (error) {
    return next(error);
  }
};
