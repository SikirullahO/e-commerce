import { prisma } from "@packages/libs/prisma";
import cron from "node-cron";

// This cron job will run every day at midnight to check for expired discount codes

cron.schedule("0 * * * *", async () => {
  try {
    const now = new Date();
    //  Delete products where `deletedAt` is older than 24 hours
    const deletedProducts = await prisma.products.deleteMany({
      where: {
        isDeleted: true,
        deletedAt: {
          lt: now,
        },
      },
    });
    console.log(
      `${deletedProducts.count} expired products permanently deleted.`,
    );
  } catch (error) {
    console.error("Error occurred while running daily cron job:", error);
  }
});
