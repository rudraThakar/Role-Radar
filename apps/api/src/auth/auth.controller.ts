import type { CookieOptions, Request, Response } from "express";

import { HttpError } from "../shared/http-error.js";
import { requireAuthUser } from "./auth.middleware.js";
import { parseGoogleLoginInput, parseLoginInput, parseRefreshTokenInput, parseRegisterInput } from "./auth.dto.js";
import type { AuthService } from "./auth.service.js";
import type { AuthResult } from "./auth.types.js";

const refreshCookieName = "roleradar.refresh";
const refreshCookiePath = "/api/v1/auth";
const refreshCookieMaxAgeMs = 30 * 24 * 60 * 60 * 1_000;

export class AuthController {
  constructor(private readonly authService: AuthService) {}

  async register(request: Request, response: Response): Promise<void> {
    this.sendAuthResult(response, await this.authService.register(parseRegisterInput(request.body)), 201);
  }

  async login(request: Request, response: Response): Promise<void> {
    this.sendAuthResult(response, await this.authService.login(parseLoginInput(request.body)), 200);
  }

  async googleLogin(request: Request, response: Response): Promise<void> {
    this.sendAuthResult(response, await this.authService.loginWithGoogle(parseGoogleLoginInput(request.body)), 200);
  }

  async refresh(request: Request, response: Response): Promise<void> {
    const refreshToken = this.readRefreshToken(request);
    this.requireCookieCsrf(request, refreshToken);
    this.sendAuthResult(response, await this.authService.refresh({ refreshToken }), 200);
  }

  async logout(request: Request, response: Response): Promise<void> {
    const refreshToken = this.readRefreshToken(request);
    this.requireCookieCsrf(request, refreshToken);
    await this.authService.logout({ refreshToken });
    response.clearCookie(refreshCookieName, refreshCookieOptions());
    response.status(204).send();
  }

  async me(request: Request, response: Response): Promise<void> {
    response.status(200).json({ data: requireAuthUser(request) });
  }

  private sendAuthResult(response: Response, result: AuthResult, status: number): void {
    response.cookie(refreshCookieName, result.refreshToken, {
      ...refreshCookieOptions(),
      maxAge: refreshCookieMaxAgeMs
    });
    response.status(status).json({
      data: {
        user: result.user,
        accessToken: result.accessToken,
        csrfToken: this.authService.createCsrfToken(result.refreshToken)
      }
    });
  }

  private readRefreshToken(request: Request): string {
    const cookieToken = parseCookies(request.header("cookie"))[refreshCookieName];
    if (cookieToken !== undefined && cookieToken.length > 0) {
      return cookieToken;
    }

    return parseRefreshTokenInput(request.body).refreshToken;
  }

  private requireCookieCsrf(request: Request, refreshToken: string): void {
    if (parseCookies(request.header("cookie"))[refreshCookieName] === undefined) {
      return;
    }

    const csrfToken = request.header("x-csrf-token");
    if (csrfToken === undefined || !this.authService.verifyCsrfToken(refreshToken, csrfToken)) {
      throw new HttpError(403, "Invalid CSRF token");
    }
  }
}

function refreshCookieOptions(): CookieOptions {
  const production = process.env.NODE_ENV === "production";
  return {
    httpOnly: true,
    partitioned: production,
    path: refreshCookiePath,
    sameSite: production ? "none" : "lax",
    secure: production
  };
}

function parseCookies(header: string | undefined): Record<string, string> {
  if (header === undefined) {
    return {};
  }

  return Object.fromEntries(
    header.split(";").flatMap((part) => {
      const separator = part.indexOf("=");
      if (separator < 1) {
        return [];
      }

      const name = part.slice(0, separator).trim();
      const value = part.slice(separator + 1).trim();
      try {
        return [[name, decodeURIComponent(value)]];
      } catch {
        return [];
      }
    })
  );
}
