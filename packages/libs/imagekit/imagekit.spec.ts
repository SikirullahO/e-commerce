import { deleteImage, ImageStorageError, uploadImage } from "./index";

const fetchMock = jest.fn();
const saved = { ...process.env };

beforeEach(() => {
  global.fetch = fetchMock as unknown as typeof fetch;
  fetchMock.mockReset();
  process.env.IMAGEKIT_PRIVATE_KEY = "private_test";
  delete process.env.IMAGEKIT_API_BASE_URL;
});
afterAll(() => {
  process.env = saved;
});

const reply = (status: number, body: unknown) => fetchMock.mockResolvedValueOnce({ ok: status < 400, status, json: async () => body });

describe("uploadImage", () => {
  it("posts the file to ImageKit with the private key and returns its id and URL", async () => {
    reply(200, { fileId: "f1", url: "https://ik.imagekit.io/ebuy/products/a.png" });
    await expect(uploadImage({ base64: "QUJD", fileName: "a.png", folder: "/products" })).resolves.toEqual({
      fileId: "f1",
      url: "https://ik.imagekit.io/ebuy/products/a.png",
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://upload.imagekit.io/api/v1/files/upload");
    expect(init.headers.Authorization).toBe(`Basic ${Buffer.from("private_test:").toString("base64")}`);
    expect((init.body as FormData).get("folder")).toBe("/products");
  });

  it("reports ImageKit's refusal, and a missing key, as ImageStorageError", async () => {
    reply(401, { message: "Your account cannot be authenticated." });
    await expect(uploadImage({ base64: "QUJD", fileName: "a.png", folder: "/products" })).rejects.toThrow(/401.*cannot be authenticated/);
    delete process.env.IMAGEKIT_PRIVATE_KEY;
    await expect(uploadImage({ base64: "QUJD", fileName: "a.png", folder: "/products" })).rejects.toBeInstanceOf(ImageStorageError);
  });

  it("uses IMAGEKIT_API_BASE_URL for both calls, over http only for localhost", async () => {
    process.env.IMAGEKIT_API_BASE_URL = "http://localhost:4012/";
    reply(200, { fileId: "f1", url: "https://ik.imagekit.io/ebuy/a.png" });
    await uploadImage({ base64: "QUJD", fileName: "a.png", folder: "/products" });
    expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:4012/api/v1/files/upload");
    process.env.IMAGEKIT_API_BASE_URL = "http://images.example";
    await expect(deleteImage("f1")).rejects.toThrow(/IMAGEKIT_API_BASE_URL/);
    process.env.IMAGEKIT_API_BASE_URL = "not a url";
    await expect(deleteImage("f1")).rejects.toThrow(new ImageStorageError("IMAGEKIT_API_BASE_URL is not a valid URL"));
  });

  it("tells a refused file from a failure worth retrying", async () => {
    reply(400, { message: "Invalid file" });
    const refused = await uploadImage({ base64: "QUJD", fileName: "a.png", folder: "/products" }).catch((e) => e);
    expect(refused).toMatchObject({ status: 400, fileRejected: true });
    for (const status of [401, 429, 500]) {
      reply(status, {});
      const failed = await uploadImage({ base64: "QUJD", fileName: "a.png", folder: "/products" }).catch((e) => e);
      expect(failed).toMatchObject({ status, fileRejected: false });
    }
    expect(new ImageStorageError("unreachable").fileRejected).toBe(false);
  });
});

describe("deleteImage", () => {
  it("deletes by id, and treats an already-deleted file as done", async () => {
    reply(204, null);
    await deleteImage("f/1");
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.imagekit.io/v1/files/f%2F1");
    expect(fetchMock.mock.calls[0][1].method).toBe("DELETE");
    reply(404, { message: "not found" });
    await expect(deleteImage("gone")).resolves.toBeUndefined();
    reply(500, {});
    await expect(deleteImage("f1")).rejects.toBeInstanceOf(ImageStorageError);
  });
});
