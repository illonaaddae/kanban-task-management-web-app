import { redactUrl } from "../../config/logger";

describe("redactUrl", () => {
  it("masks the OAuth nonce, state and code", () => {
    expect(redactUrl(`/auth/google?nonce=${"n".repeat(64)}`)).toBe(
      "/auth/google?nonce=[REDACTED]",
    );
    expect(redactUrl("/auth/google/callback?code=abc&state=def&scope=email")).toBe(
      "/auth/google/callback?code=[REDACTED]&state=[REDACTED]&scope=email",
    );
  });

  it("leaves other URLs untouched", () => {
    expect(redactUrl("/boards?page=2&limit=10")).toBe("/boards?page=2&limit=10");
  });
});
