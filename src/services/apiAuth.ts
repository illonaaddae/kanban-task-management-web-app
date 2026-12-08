import { api, API_URL, tokenStore } from "./api";
import type { AuthService, User } from "./authTypes";

/** The user shape the API returns - `id` already mapped from `_id` server-side. */
interface ApiUser {
  id: string;
  name: string;
  email: string;
  role: "admin" | "editor" | "viewer";
  themePreference: "light" | "dark";
  avatar?: string;
  emailVerified?: boolean;
}

interface AuthResponse {
  user: ApiUser;
  accessToken: string;
  refreshToken: string;
}

/** sessionStorage key for the nonce that ties a Google return to this tab. */
export const OAUTH_NONCE_KEY = "kanban_oauth_nonce";

/** The only route the backend sends sign-in tokens to. */
const OAUTH_RETURN_PATH = "/login";

function createOAuthNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function toUser(user: ApiUser): User {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    avatar: user.avatar,
    themePreference: user.themePreference,
    emailVerified: user.emailVerified,
  };
}

/**
 * Reads a data URL out of a File.
 *
 * The API stores `avatar` as a string, so an upload becomes a data URL rather
 * than a multipart body. The server caps JSON at 1mb, which bounds the size.
 */
function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read the selected image"));
    reader.readAsDataURL(file);
  });
}

/**
 * `AuthService` backed by the Express API.
 *
 * Tokens live in localStorage via `tokenStore`; `kanban_user` is still written
 * because parts of the existing app read it directly as a "someone is signed
 * in" hint.
 */
export class ApiAuthService implements AuthService {
  private store(response: AuthResponse): User {
    tokenStore.set(response.accessToken, response.refreshToken);
    localStorage.setItem("kanban_user", response.user.name);
    return toUser(response.user);
  }

  async login(email: string, password: string): Promise<User> {
    const response = await api.post<AuthResponse>(
      "/auth/login",
      { email, password },
      { skipAuth: true },
    );

    return this.store(response);
  }

  async register(email: string, password: string, name: string): Promise<User> {
    const response = await api.post<AuthResponse>(
      "/auth/register",
      { name, email, password },
      { skipAuth: true },
    );

    return this.store(response);
  }

  async logout(): Promise<void> {
    try {
      // Bumps tokenVersion server-side, killing every other session too.
      await api.post("/auth/logout");
    } catch {
      // An expired or already-invalid token still means "log me out" locally -
      // never leave the user stuck on a screen they cannot leave.
    } finally {
      tokenStore.clear();
      localStorage.removeItem("kanban_user");
    }
  }

  async getCurrentUser(): Promise<User | null> {
    if (!tokenStore.isAuthenticated) return null;

    try {
      const { user } = await api.get<{ user: ApiUser }>("/auth/me");
      return toUser(user);
    } catch {
      // The token was rejected and could not be refreshed - treat as signed out
      // rather than surfacing an error on every page load.
      tokenStore.clear();
      localStorage.removeItem("kanban_user");
      return null;
    }
  }

  async updateProfile(name: string, avatarFile?: File): Promise<User> {
    const payload: { name: string; avatar?: string } = { name };
    if (avatarFile) payload.avatar = await readAsDataUrl(avatarFile);

    const { user } = await api.patch<{ user: ApiUser }>("/users/me", payload);

    localStorage.setItem("kanban_user", user.name);
    return toUser(user);
  }

  /**
   * Hands the browser to the backend, which redirects to Google and comes back
   * to `/login#token=…&refresh=…&nonce=…`. Never resolves - the page is
   * navigating.
   *
   * The nonce is kept in sessionStorage and echoed back by the backend, so
   * `handleOAuthCallback` only accepts tokens from a sign-in this tab started.
   */
  async loginWithGoogle(): Promise<void> {
    const nonce = createOAuthNonce();
    sessionStorage.setItem(OAUTH_NONCE_KEY, nonce);
    window.location.href = `${API_URL}/auth/google?nonce=${encodeURIComponent(nonce)}`;
  }

  async loginWithSlack(): Promise<void> {
    throw new Error("Slack sign-in is not supported");
  }

  /**
   * Completes the Google round trip.
   *
   * Tokens arrive in the URL **hash** rather than the query string, so they
   * never reach the server's access logs. The hash is cleared immediately with
   * `replaceState`, so the tokens do not sit in history or get copy-pasted with
   * the URL.
   *
   * Tokens are only accepted on `/login` and only when the fragment's `nonce`
   * matches the one `loginWithGoogle` stored. Anything else is a link someone
   * crafted to sign this browser into their own account (login CSRF), and is
   * dropped without touching the current session.
   *
   * The Appwrite implementation took `(userId, secret)`; those are ignored here
   * because the tokens come from the fragment. The signature stays the same so
   * the store's call site does not have to branch on the provider.
   */
  async handleOAuthCallback(): Promise<User | null> {
    const hash = window.location.hash.startsWith("#")
      ? window.location.hash.slice(1)
      : window.location.hash;

    if (hash) {
      const params = new URLSearchParams(hash);
      const accessToken = params.get("token");
      const refreshToken = params.get("refresh");

      if (accessToken) {
        const expectedNonce = sessionStorage.getItem(OAUTH_NONCE_KEY);
        // One-shot: a nonce is spent by the first return that presents tokens.
        sessionStorage.removeItem(OAUTH_NONCE_KEY);

        window.history.replaceState(
          null,
          "",
          window.location.pathname + window.location.search,
        );

        const startedHere =
          window.location.pathname === OAUTH_RETURN_PATH &&
          !!expectedNonce &&
          params.get("nonce") === expectedNonce;

        if (startedHere) {
          tokenStore.set(accessToken, refreshToken ?? undefined);
        } else {
          console.warn("[OAuth] Ignored sign-in tokens this browser did not request");
        }
      }
    }

    return this.getCurrentUser();
  }
}

export default ApiAuthService;
