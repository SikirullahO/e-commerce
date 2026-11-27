import imagekit from "@packages/libs/imagekit";
import { prisma } from "@packages/libs/prisma";
import cron from "node-cron";

/**
 * Permanently removes products whose soft-delete restore window has expired,
 * together with their image records and the files stored in ImageKit.
 */
export const purgeExpiredProducts = async () => {
  const expired = await prisma.products.findMany({
    where: { isDeleted: true, deletedAt: { lt: new Date() } },
    select: { id: true, images: { select: { id: true, file_id: true } } },
  });

  let purged = 0;
  for (const product of expired) {
    try {
      for (const image of product.images) {
        await imagekit.deleteFile(image.file_id).catch((error: unknown) => {
          // A file that is already gone should not block the purge.
          console.warn(`Could not delete ImageKit file ${image.file_id}:`, error);
        });
      }
      await prisma.$transaction([
        prisma.images.deleteMany({ where: { productsId: product.id } }),
        prisma.products.delete({ where: { id: product.id } }),
      ]);
      purged += 1;
    } catch (error) {
      console.error(`Failed to purge product ${product.id}:`, error);
    }
  }

  if (expired.length > 0) {
    console.log(`${purged}/${expired.length} expired products permanently deleted.`);
  }
};

// Runs at the start of every hour.
cron.schedule("0 * * * *", () => {
  purgeExpiredProducts().catch((error: unknown) => {
    console.error("Product purge job failed:", error);
  });
});
