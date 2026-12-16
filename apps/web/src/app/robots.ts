import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/env';

/** 爬虫规则：默认全站可抓，指向 sitemap.xml。 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: '*', allow: '/' }],
    sitemap: SITE_URL + '/sitemap.xml',
  };
}
