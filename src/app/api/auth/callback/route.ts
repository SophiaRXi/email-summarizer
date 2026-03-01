import { NextResponse } from "next/server";
import { writeSession } from "@/lib/session";

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function buildAuthorityBase(): string {
  const tenantId = process.env.MICROSOFT_TENANT_ID || "common";
  return `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0`;
}

async function fetchProfile(accessToken: string): Promise<{ accountEmail?: string; accountName?: string }> {
  const response = await fetch("https://graph.microsoft.com/v1.0/me?$select=displayName,mail,userPrincipalName", {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });

  if (!response.ok) {
    return {};
  }

  const payload = (await response.json()) as {
    displayName?: string;
    mail?: string;
    userPrincipalName?: string;
  };

  return {
    accountName: payload.displayName,
    accountEmail: payload.mail || payload.userPrincipalName,
  };
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const errorDescription = url.searchParams.get("error_description");

  if (!code) {
    return NextResponse.redirect(
      new URL(`/?error=${encodeURIComponent(errorDescription || "Missing authorization code.")}`, url.origin),
    );
  }

  const cookieHeader = request.headers.get("cookie") || "";
  const stateMatch = cookieHeader.match(/(?:^|;\s*)oauth_state=([^;]+)/);
  const verifierMatch = cookieHeader.match(/(?:^|;\s*)oauth_code_verifier=([^;]+)/);
  const expectedState = stateMatch ? decodeURIComponent(stateMatch[1]) : "";
  const codeVerifier = verifierMatch ? decodeURIComponent(verifierMatch[1]) : "";

  if (!state || !expectedState || state !== expectedState || !codeVerifier) {
    return NextResponse.redirect(new URL("/?error=Invalid%20OAuth%20state.", url.origin));
  }

  const clientId = requiredEnv("MICROSOFT_CLIENT_ID");
  const clientSecret = process.env.MICROSOFT_CLIENT_SECRET;
  const redirectUri = process.env.MICROSOFT_REDIRECT_URI || `${url.origin}/api/auth/callback`;

  const tokenBody = new URLSearchParams({
    client_id: clientId,
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    code_verifier: codeVerifier,
  });
  if (clientSecret) {
    tokenBody.set("client_secret", clientSecret);
  }

  const tokenResponse = await fetch(`${buildAuthorityBase()}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: tokenBody,
    cache: "no-store",
  });

  if (!tokenResponse.ok) {
    const errorPayload = (await tokenResponse.json().catch(() => null)) as
      | { error?: string; error_description?: string }
      | null;
    const details = errorPayload?.error_description || errorPayload?.error || "Failed to exchange token.";
    const shortDetails = details.slice(0, 180);
    console.error("Microsoft token exchange failed:", errorPayload);
    return NextResponse.redirect(new URL(`/?error=${encodeURIComponent(shortDetails)}`, url.origin));
  }

  const tokenPayload = (await tokenResponse.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    token_type: string;
    scope?: string;
  };
  const profile = await fetchProfile(tokenPayload.access_token);

  await writeSession({
    accessToken: tokenPayload.access_token,
    refreshToken: tokenPayload.refresh_token,
    expiresAt: Date.now() + tokenPayload.expires_in * 1000,
    tokenType: tokenPayload.token_type || "Bearer",
    scope: tokenPayload.scope,
    accountEmail: profile.accountEmail,
    accountName: profile.accountName,
  }, "outlook");

  const response = NextResponse.redirect(new URL("/", url.origin));
  response.cookies.set("oauth_state", "", {
    path: "/",
    maxAge: 0,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
  response.cookies.set("oauth_code_verifier", "", {
    path: "/",
    maxAge: 0,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });

  return response;
}
