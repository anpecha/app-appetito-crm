import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// No incremental cache override for now: the CRM is authenticated and
// mostly dynamic, so pages render per request. If static/ISR caching
// becomes necessary, add the R2 incremental cache here and the
// NEXT_INC_CACHE_R2_BUCKET binding in wrangler.jsonc
// (see https://opennext.js.org/cloudflare/caching).
export default defineCloudflareConfig();
