import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/constants";

/**
 * `/api/*` is JSON for the app itself (RPC proxy, indexes, blob downloads). Crawling it only produces 4xx/5xx
 * reports in Search Console when the RPC is slow or rate limited, so keep crawlers on pages.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/api/"],
      },
      {
        userAgent: "Googlebot",
        allow: "/",
        disallow: ["/api/"],
      },
      {
        userAgent: "Bingbot",
        allow: "/",
        disallow: ["/api/"],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
