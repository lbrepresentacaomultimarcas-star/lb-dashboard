import type { MetadataRoute } from "next";

const SITE_URL = "https://lb-dashboard-virid.vercel.app";

/** Só a tela de login: é a única página do CRM que aparece na busca. */
export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: `${SITE_URL}/login`, changeFrequency: "yearly", priority: 1 }];
}
