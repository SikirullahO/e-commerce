import "dotenv/config";
import { prisma } from "@packages/libs/prisma";

const initializeSiteConfig = async () => {
  const existingConfig = await prisma.site_config.findFirst();
  if (!existingConfig) {
    await prisma.site_config.create({
      data: {
        categories: [
          "Electronics",
          "Fashion",
          "Home & Kitchen",
          "Sports & Fitness",
        ],
        subCategories: {
          Electronics: ["Mobiles", "Laptops", "Accessories", "Gaming"],
          Fashion: ["Men", "Women", "Kids", "Footwear"],
          "Home & Kitchen": ["Furniture", "Appliances", "Decor"],
          "Sports & Fitness": [
            "Gym Equipment",
            "Outdoor Sports",
            "Wearables",
          ],
        },
      },
    });
  }
};

export default initializeSiteConfig;
