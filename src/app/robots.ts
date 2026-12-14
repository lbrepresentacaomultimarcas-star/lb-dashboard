import type { MetadataRoute } from "next";

const SITE_URL = "https://lb-dashboard-virid.vercel.app";

/**
 * Robôs de busca: só a tela de login. Todo o resto é sistema interno.
 * (As páginas internas também levam `noindex`, então ficam fora mesmo se
 * algum link vazar.)
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: ["/login$"], disallow: "/" },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
