import axios, { AxiosError, AxiosInstance, InternalAxiosRequestConfig } from "axios";

interface ApiClientOptions {
  baseURL: string | undefined;
  /** Endpoint that renews this role's access token from its refresh cookie. */
  refreshPath: string;
  /**
   * Endpoints whose 401 means "wrong credentials" or "no session yet" rather
   * than "access token expired", so they are never retried after a refresh.
   */
  noRefreshPaths: string[];
}

type RetriableConfig = InternalAxiosRequestConfig & { _retried?: boolean };

/**
 * An axios client for the browser apps. When the access token has expired it
 * renews it once (concurrent requests share that single renewal) and retries.
 *
 * It never redirects on its own: a visitor who is not signed in may browse,
 * sign up or verify a code, and pages that need a session send the visitor
 * to the login page themselves.
 */
export const createApiClient = ({
  baseURL,
  refreshPath,
  noRefreshPaths,
}: ApiClientOptions): AxiosInstance => {
  const client = axios.create({ baseURL, withCredentials: true });
  let renewal: Promise<void> | null = null;

  const renewSession = () => {
    renewal ??= axios
      .post(`${baseURL ?? ""}${refreshPath}`, {}, { withCredentials: true })
      .then(() => undefined)
      .finally(() => {
        renewal = null;
      });
    return renewal;
  };

  client.interceptors.response.use(
    (response) => response,
    async (error: AxiosError) => {
      const config = error.config as RetriableConfig | undefined;
      const path = config?.url ?? "";
      const canRenew =
        error.response?.status === 401 &&
        config !== undefined &&
        !config._retried &&
        !noRefreshPaths.some((excluded) => path.startsWith(excluded));
      if (!canRenew) return Promise.reject(error);

      config._retried = true;
      try {
        await renewSession();
      } catch {
        // No valid session: report the original 401 to the caller.
        return Promise.reject(error);
      }
      return client(config);
    },
  );

  return client;
};

/** True when a request failed because the visitor is not signed in. */
export const isUnauthenticated = (error: unknown): boolean =>
  axios.isAxiosError(error) && error.response?.status === 401;
