import { queryOne, Queryable } from "../index";

export interface SiteConfig {
  categories: string[];
  subCategories: Record<string, string[]>;
}

export const getSiteConfig = async (db?: Queryable): Promise<SiteConfig | null> => {
  const row = await queryOne<{
    categories: string[];
    sub_categories: Record<string, string[]>;
  }>("SELECT categories, sub_categories FROM site_config", [], db);

  return row ? { categories: row.categories, subCategories: row.sub_categories } : null;
};
