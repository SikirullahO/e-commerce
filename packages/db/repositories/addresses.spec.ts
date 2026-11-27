import { closePool, resetTables } from "../test/helpers";
import { createUser } from "./accounts";
import {
  AddressInput,
  AddressLimitError,
  createUserAddress,
  deleteUserAddress,
  findUserAddress,
  listUserAddresses,
  MAX_ADDRESSES_PER_USER,
  updateUserAddress,
} from "./addresses";

beforeEach(resetTables);
afterAll(closePool);

const input = (overrides: Partial<AddressInput> = {}): AddressInput => ({
  label: "Home",
  fullName: "Bola Ade",
  phoneNumber: "+2348012345678",
  line1: "12 Allen Avenue",
  city: "Ikeja",
  state: "Lagos",
  country: "NG",
  isDefault: false,
  ...overrides,
});

const buyer = (email = "buyer@example.com") =>
  createUser({ name: "Buyer", email, passwordHash: null });

const defaults = async (userId: string) =>
  (await listUserAddresses(userId)).filter((a) => a.isDefault).map((a) => a.label);

describe("addresses", () => {
  it("makes the first address the default", async () => {
    const user = await buyer();
    const first = await createUserAddress(user.id, input());
    const second = await createUserAddress(user.id, input({ label: "Work" }));

    expect(first?.isDefault).toBe(true);
    expect(second?.isDefault).toBe(false);
  });

  it("moves the default when another address is made default", async () => {
    const user = await buyer();
    await createUserAddress(user.id, input());
    const work = await createUserAddress(user.id, input({ label: "Work" }));

    await updateUserAddress(work!.id, user.id, input({ label: "Work", isDefault: true }));
    expect(await defaults(user.id)).toEqual(["Work"]);
  });

  it("keeps a single default when defaults are created concurrently", async () => {
    const user = await buyer();
    await Promise.all(
      ["A", "B", "C", "D"].map((label) =>
        createUserAddress(user.id, input({ label, isDefault: true })),
      ),
    );
    expect(await defaults(user.id)).toHaveLength(1);
    expect(await listUserAddresses(user.id)).toHaveLength(4);
  });

  it("promotes another address when the default is deleted", async () => {
    const user = await buyer();
    const home = await createUserAddress(user.id, input());
    await createUserAddress(user.id, input({ label: "Work" }));

    expect(await deleteUserAddress(home!.id, user.id)).toBe(true);
    expect(await defaults(user.id)).toEqual(["Work"]);
  });

  it("never exposes or changes another buyer's address", async () => {
    const owner = await buyer("owner@example.com");
    const other = await buyer("other@example.com");
    const address = await createUserAddress(owner.id, input());

    expect(await findUserAddress(address!.id, other.id)).toBeNull();
    expect(await updateUserAddress(address!.id, other.id, input({ label: "Hacked" }))).toBeNull();
    expect(await deleteUserAddress(address!.id, other.id)).toBe(false);
    expect((await findUserAddress(address!.id, owner.id))?.label).toBe("Home");
  });

  it(`limits each buyer to ${MAX_ADDRESSES_PER_USER} addresses`, async () => {
    const user = await buyer();
    for (let i = 0; i < MAX_ADDRESSES_PER_USER; i++) {
      await createUserAddress(user.id, input({ label: `A${i}` }));
    }
    await expect(createUserAddress(user.id, input())).rejects.toBeInstanceOf(AddressLimitError);
  }, 60_000);
});
