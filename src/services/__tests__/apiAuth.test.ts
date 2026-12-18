import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ApiAuthService, OAUTH_NONCE_KEY } from '../apiAuth';
import { ACCESS_TOKEN_KEY, REFRESH_TOKEN_KEY } from '../api';

/**
 * The Google return must only be accepted when this tab started the sign-in.
 * A crafted `#token=` link would otherwise sign the visitor into someone
 * else's account (login CSRF).
 */

const service = new ApiAuthService();
const NONCE = 'a'.repeat(64);

function visit(url: string) {
  window.history.replaceState(null, '', url);
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  globalThis.fetch = vi.fn(async () =>
    new Response(
      JSON.stringify({
        status: 'success',
        data: {
          user: { id: 'u1', name: 'Alice', email: 'a@example.com', role: 'editor', themePreference: 'light' },
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ),
  ) as unknown as typeof fetch;
});

afterEach(() => {
  vi.restoreAllMocks();
  visit('/');
});

describe('ApiAuthService.handleOAuthCallback', () => {
  it('stores tokens when the nonce matches the one this tab saved', async () => {
    sessionStorage.setItem(OAUTH_NONCE_KEY, NONCE);
    visit(`/login#token=new-access&refresh=new-refresh&nonce=${NONCE}`);

    const user = await service.handleOAuthCallback();

    expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBe('new-access');
    expect(localStorage.getItem(REFRESH_TOKEN_KEY)).toBe('new-refresh');
    expect(user?.email).toBe('a@example.com');
    expect(sessionStorage.getItem(OAUTH_NONCE_KEY)).toBeNull();
    expect(window.location.hash).toBe('');
  });

  it('ignores tokens when no sign-in was started in this tab', async () => {
    localStorage.setItem(ACCESS_TOKEN_KEY, 'victim-access');
    localStorage.setItem(REFRESH_TOKEN_KEY, 'victim-refresh');
    visit(`/login#token=attacker-access&refresh=attacker-refresh&nonce=${NONCE}`);

    await service.handleOAuthCallback();

    expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBe('victim-access');
    expect(localStorage.getItem(REFRESH_TOKEN_KEY)).toBe('victim-refresh');
    expect(window.location.hash).toBe('');
  });

  it('ignores tokens whose nonce does not match', async () => {
    sessionStorage.setItem(OAUTH_NONCE_KEY, NONCE);
    visit(`/login#token=attacker-access&refresh=attacker-refresh&nonce=${'b'.repeat(64)}`);

    await service.handleOAuthCallback();

    expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBeNull();
    // Spent either way, so it cannot be paired with a later forged link.
    expect(sessionStorage.getItem(OAUTH_NONCE_KEY)).toBeNull();
  });

  it('ignores tokens without a nonce', async () => {
    sessionStorage.setItem(OAUTH_NONCE_KEY, NONCE);
    visit('/login#token=attacker-access&refresh=attacker-refresh');

    await service.handleOAuthCallback();

    expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBeNull();
  });

  it('ignores tokens on any route other than /login', async () => {
    sessionStorage.setItem(OAUTH_NONCE_KEY, NONCE);
    visit(`/#token=attacker-access&refresh=attacker-refresh&nonce=${NONCE}`);

    await service.handleOAuthCallback();

    expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBeNull();
    expect(window.location.hash).toBe('');
  });
});
