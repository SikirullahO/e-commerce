import { randomUUID } from "crypto";
import { NextFunction, Request, Response } from "express";
import redis from "@packages/libs/redis";
import {
  AuthError,
  ConflictError,
  ServiceUnavailableError,
  ValidationError,
} from "@packages/error-handler";
import {
  findPayoutAccount,
  PayoutAccount,
  savePayoutAccount,
} from "@packages/db/repositories/payout-accounts";
import {
  Bank,
  createSubaccount,
  listBanks,
  PaystackError,
  resolveAccount,
  updateSubaccount,
} from "@packages/payments/paystack";
import { parsePayoutAccountInput, platformPercentage } from "../utils/payout.validation";

const BANKS_CACHE_KEY = "paystack:banks:ng";
const BANKS_CACHE_SECONDS = 24 * 60 * 60;
const SETUP_LOCK_SECONDS = 60;
/** Deletes the lock only if it still holds this request's token. */
const RELEASE_LOCK_SCRIPT = `
  if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) end
  return 0`;

/**
 * Paystack's test bank. Test-mode keys can verify account 0000000000 at this
 * bank, so it is offered only when a test key is configured.
 */
const TEST_BANK: Bank = { name: "Paystack Test Bank (test mode)", code: "001" };
const isTestMode = () => (process.env.PAYSTACK_SECRET_KEY ?? "").startsWith("sk_test_");

const loadBanks = async (): Promise<Bank[]> => {
  const cached = await redis.get(BANKS_CACHE_KEY);
  if (cached) return JSON.parse(cached) as Bank[];
  const banks = await listBanks();
  // An empty list means Paystack had a problem; do not keep it for a day.
  if (banks.length === 0) throw new PaystackError("Paystack returned no banks");
  await redis.set(BANKS_CACHE_KEY, JSON.stringify(banks), "EX", BANKS_CACHE_SECONDS);
  return banks;
};

const availableBanks = async (): Promise<Bank[]> => {
  const banks = await loadBanks();
  return isTestMode() ? [TEST_BANK, ...banks.filter((bank) => bank.code !== TEST_BANK.code)] : banks;
};

/** What the seller UI may show: never the full account number. */
const toApiPayoutAccount = (account: PayoutAccount | null) =>
  account && {
    bankCode: account.bankCode,
    bankName: account.bankName,
    accountName: account.accountName,
    accountNumberLast4: account.accountNumberLast4,
    connected: account.paystackSubaccountCode !== null,
    updatedAt: account.updatedAt,
  };

// banks a seller can be paid into
export const getPayoutBanks = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.status(200).json({ success: true, banks: await availableBanks() });
  } catch (error) {
    if (error instanceof PaystackError) {
      console.error("Paystack bank list failed:", error.message);
      return next(new ServiceUnavailableError("The bank list could not be loaded. Please try again."));
    }
    next(error);
  }
};

// the signed-in seller's payout account
export const getPayoutAccount = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const seller = req.seller;
    if (!seller) throw new AuthError();
    const account = await findPayoutAccount(seller.id);
    res.status(200).json({ success: true, account: toApiPayoutAccount(account) });
  } catch (error) {
    next(error);
  }
};

/**
 * Verifies the seller's bank account with Paystack, saves it, and creates (or
 * updates) the Paystack subaccount their share of each payment settles into.
 * If the account is verified but Paystack will not create the subaccount, the
 * account is still saved and reported as not connected, so the seller can
 * finish signing up and try connecting again later.
 */
export const savePayoutAccountDetails = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const seller = req.seller;
  if (!seller) return next(new AuthError());
  const lockKey = `payout_setup_lock:${seller.id}`;
  // Identifies this request's lock, so it never releases one a later request took.
  const lockToken = randomUUID();
  let locked = false;

  try {
    if (!seller.shop) throw new ValidationError("Create your shop before adding a bank account.");
    const { bankCode, accountNumber } = parsePayoutAccountInput(req.body);

    const bank = (await availableBanks()).find((item) => item.code === bankCode);
    if (!bank) throw new ValidationError("Choose your bank from the list.");

    locked = (await redis.set(lockKey, lockToken, "EX", SETUP_LOCK_SECONDS, "NX")) === "OK";
    if (!locked) throw new ConflictError("Your bank account is already being saved.");

    let accountName: string;
    try {
      ({ accountName } = await resolveAccount(accountNumber, bank.code));
    } catch (error) {
      if (error instanceof PaystackError && error.status !== undefined && error.status < 500) {
        throw new ValidationError("This account number could not be found at the bank you chose.");
      }
      if (error instanceof PaystackError) {
        console.error("Paystack account lookup failed:", error.message);
        throw new ServiceUnavailableError("Your bank account could not be checked. Please try again.");
      }
      throw error;
    }

    accountName = accountName.trim();
    if (!accountName) {
      throw new ServiceUnavailableError("Your bank did not return the account name. Please try again.");
    }

    const details = {
      sellerId: seller.id,
      bankCode: bank.code,
      bankName: bank.name,
      accountName,
      accountNumberLast4: accountNumber.slice(-4),
    };
    const subaccountInput = {
      businessName: seller.shop.name,
      bankCode: bank.code,
      accountNumber,
      percentageCharge: platformPercentage(process.env.PLATFORM_COMMISSION_BPS),
    };
    const existing = await findPayoutAccount(seller.id);

    let saved: PayoutAccount;
    let connectError: string | null = null;
    if (existing?.paystackSubaccountCode) {
      // Switch Paystack first: saving the new details before that would show
      // a bank that payouts do not go to.
      try {
        await updateSubaccount(existing.paystackSubaccountCode, subaccountInput);
      } catch (error) {
        if (!(error instanceof PaystackError)) throw error;
        console.error(`Paystack subaccount update failed for seller ${seller.id}:`, error.message);
        throw new ServiceUnavailableError(
          "Paystack could not switch your payouts to this account, so your current account is still used. Please try again.",
        );
      }
      saved = await savePayoutAccount({
        ...details,
        paystackSubaccountCode: existing.paystackSubaccountCode,
      });
    } else {
      // Save the verified account first, so a failed save can never leave a
      // Paystack subaccount that is not recorded here.
      saved = await savePayoutAccount({ ...details, paystackSubaccountCode: null });
      let created: string | null = null;
      try {
        ({ subaccountCode: created } = await createSubaccount(subaccountInput));
        saved = await savePayoutAccount({ ...details, paystackSubaccountCode: created });
      } catch (error) {
        if (created) {
          console.error(
            `Paystack subaccount ${created} was created for seller ${seller.id} but could not be saved.`,
          );
        }
        if (!(error instanceof PaystackError)) throw error;
        console.error(`Paystack subaccount setup failed for seller ${seller.id}:`, error.message);
        connectError = error.message;
      }
    }

    res.status(200).json({
      success: true,
      account: toApiPayoutAccount(saved),
      message: connectError
        ? `Your account was verified, but Paystack has not connected it yet (${connectError}). You can try again from the Payments page in your dashboard.`
        : "Your bank account is connected.",
    });
  } catch (error) {
    next(error);
  } finally {
    if (locked) {
      await redis.eval(RELEASE_LOCK_SCRIPT, 1, lockKey, lockToken).catch((error: unknown) => {
        console.error("Could not release the payout setup lock:", error);
      });
    }
  }
};
