import pino from "pino";
import { env } from "./env";

export const logger = pino({
  level: env.isTest ? "silent" : env.LOG_LEVEL,

  // Never let a credential reach the log sink - Render retains logs, and an
  // Authorization header logged once is a token leaked for its whole lifetime.
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "res.headers['set-cookie']",
      "req.query.code",
      "req.query.state",
      "req.query.nonce",
      "password",
      "*.password",
      "*.passwordConfirm",
      "token",
      "*.token",
      "accessToken",
      "*.accessToken",
      "refreshToken",
      "*.refreshToken",
      "client_secret",
      "*.client_secret",
    ],
    censor: "[REDACTED]",
  },

  ...(env.isDevelopment && {
    transport: {
      target: "pino-pretty",
      options: {
        colorize: true,
        translateTime: "SYS:HH:MM:ss",
        ignore: "pid,hostname",
      },
    },
  }),
});

/** Query parameters that carry OAuth secrets: the code, the CSRF state, and the frontend's sign-in nonce. */
const SENSITIVE_QUERY_PARAM = /([?&](?:code|state|nonce)=)[^&#]*/gi;

/** Masks OAuth secrets in a request URL before it is logged. */
export function redactUrl(url: string): string {
  return url.replace(SENSITIVE_QUERY_PARAM, "$1[REDACTED]");
}

export default logger;
