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
import { activeProviderId, Bank, getPayoutProvider, PaymentProviderError, PayoutProvider } from "@packages/payments";
import { parsePayoutAccountInput, platformPercentage } from "../utils/payout.validation";

const BANKS_CACHE_SECONDS = 24 * 60 * 60;
const SETUP_LOCK_SECONDS = 60;
/** Deletes the lock only if it still holds this request's token. */
const RELEASE_LOCK_SCRIPT = `
  if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) end
  return 0`;

/** The provider sellers are paid through (PAYMENT_PROVIDER, or Paystack); checked at startup. */
const PROVIDER_ID = activeProviderId();
const payoutProvider = () => getPayoutProvider(PROVIDER_ID);

const loadBanks = async (provider: PayoutProvider): Promise<Bank[]> => {
  const cacheKey = `payout-banks:${provider.id}:ng`;
  const cached = await redis.get(cacheKey);
  if (cached) return JSON.parse(cached) as Bank[];
  const banks = await provider.listBanks();
  // An empty list means the provider had a problem; do not keep it for a day.
  if (banks.length === 0) throw new PaymentProviderError("The provider returned no banks", provider.id);
  await redis.set(cacheKey, JSON.stringify(banks), "EX", BANKS_CACHE_SECONDS);
  return banks;
};

/** The provider's banks, with its test bank first when test credentials are configured. */
const availableBanks = async (provider: PayoutProvider): Promise<Bank[]> => {
  const banks = await loadBanks(provider);
  const test = provider.isTestMode() ? provider.testBank : null;
  return test ? [test, ...banks.filter((bank) => bank.code !== test.code)] : banks;
};

/** What the seller UI may show: never the full account number. */
const toApiPayoutAccount = (account: PayoutAccount | null) =>
  account && {
    bankCode: account.bankCode,
    bankName: account.bankName,
    accountName: account.accountName,
    accountNumberLast4: account.accountNumberLast4,
    // Connected to the provider payments currently go through.
    connected: account.providerAccountCode !== null && account.provider === PROVIDER_ID,
    updatedAt: account.updatedAt,
  };

// banks a seller can be paid into
export const getPayoutBanks = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.status(200).json({ success: true, banks: await availableBanks(payoutProvider()) });
  } catch (error) {
    if (error instanceof PaymentProviderError) {
      console.error(`Bank list from ${error.provider} failed:`, error.message);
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
 * Verifies the seller's bank account with the payment provider, saves it, and
 * creates (or updates) the settlement account their share of each payment is
 * sent to. If the account is verified but the provider will not set up the
 * settlement account, the account is still saved and reported as not
 * connected, so the seller can finish signing up and try again later.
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
    const provider = payoutProvider();
    const providerName = provider.id === "paystack" ? "Paystack" : provider.id;

    const bank = (await availableBanks(provider)).find((item) => item.code === bankCode);
    if (!bank) throw new ValidationError("Choose your bank from the list.");

    locked = (await redis.set(lockKey, lockToken, "EX", SETUP_LOCK_SECONDS, "NX")) === "OK";
    if (!locked) throw new ConflictError("Your bank account is already being saved.");

    let accountName: string;
    try {
      ({ accountName } = await provider.resolveAccount(accountNumber, bank.code));
    } catch (error) {
      if (error instanceof PaymentProviderError && error.status !== undefined && error.status < 500) {
        throw new ValidationError("This account number could not be found at the bank you chose.");
      }
      if (error instanceof PaymentProviderError) {
        console.error(`${providerName} account lookup failed:`, error.message);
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
      provider: provider.id,
    };
    const settlementInput = {
      businessName: seller.shop.name,
      bankCode: bank.code,
      accountNumber,
      platformPercentage: platformPercentage(process.env.PLATFORM_COMMISSION_BPS),
    };
    const existing = await findPayoutAccount(seller.id);
    // A settlement account at another provider cannot be reused here.
    const existingCode = existing?.provider === provider.id ? existing.providerAccountCode : null;

    let saved: PayoutAccount;
    let connectError: string | null = null;
    if (existingCode) {
      // Switch the provider first: saving the new details before that would
      // show a bank that payouts do not go to.
      try {
        await provider.saveSettlementAccount(settlementInput, existingCode);
      } catch (error) {
        if (!(error instanceof PaymentProviderError)) throw error;
        console.error(`${providerName} settlement account update failed for seller ${seller.id}:`, error.message);
        throw new ServiceUnavailableError(
          `${providerName} could not switch your payouts to this account, so your current account is still used. Please try again.`,
        );
      }
      saved = await savePayoutAccount({ ...details, providerAccountCode: existingCode });
    } else {
      // Save the verified account first, so a failed save can never leave a
      // settlement account at the provider that is not recorded here.
      saved = await savePayoutAccount({ ...details, providerAccountCode: null });
      let created: string | null = null;
      try {
        created = await provider.saveSettlementAccount(settlementInput, null);
        saved = await savePayoutAccount({ ...details, providerAccountCode: created });
      } catch (error) {
        if (created) {
          console.error(`${providerName} account ${created} was created for seller ${seller.id} but could not be saved.`);
        }
        if (!(error instanceof PaymentProviderError)) throw error;
        console.error(`${providerName} settlement account setup failed for seller ${seller.id}:`, error.message);
        connectError = error.message;
      }
    }

    res.status(200).json({
      success: true,
      account: toApiPayoutAccount(saved),
      message: connectError
        ? `Your account was verified, but ${providerName} has not connected it yet (${connectError}). You can try again from the Payments page in your dashboard.`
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
