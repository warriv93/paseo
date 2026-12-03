import { isHttpUrl } from "@/utils/http-url";

export interface UrlInterceptingOpener {
  setUrlInterceptor?: (interceptor: ((url: string) => Promise<boolean>) | null) => void;
}

export function routeHostUrlOpens(
  opener: UrlInterceptingOpener,
  open: (url: string) => Promise<void>,
): () => void {
  const setInterceptor = opener.setUrlInterceptor;
  if (!setInterceptor) return () => {};
  setInterceptor(async (url) => {
    if (!isHttpUrl(url)) return false;
    await open(url);
    return true;
  });
  return () => setInterceptor(null);
}
