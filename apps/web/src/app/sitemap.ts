import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/env';

/** 站点地图：新增公开页面时同步登记。 */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: SITE_URL, lastModified: new Date() },
    { url: SITE_URL + '/notes', lastModified: new Date() },
  ];
}
