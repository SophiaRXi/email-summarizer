import { NextResponse } from "next/server";
import { writeSession } from "@/lib/session";

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

async function fetchProfile(accessToken: string): Promise<{ accountEmail?: string; accountName?: string }> {
  const response = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });
  if (!response.ok) {
    return {};
  }

  const payload = (await response.json()) as {
    email?: string;
    name?: string;
  };
  return {
    accountEmail: payload.email,
    accountName: payload.name,
  };
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const error = url.searchParams.get("error");

  if (!code) {
    return NextResponse.redirect(new URL(`/?error=${encodeURIComponent(error || "Missing authorization code.")}`, url.origin));
  }

  const cookieHeader = request.headers.get("cookie") || "";
  const stateMatch = cookieHeader.match(/(?:^|;\s*)google_oauth_state=([^;]+)/);
  const verifierMatch = cookieHeader.match(/(?:^|;\s*)google_oauth_code_verifier=([^;]+)/);
  const expectedState = stateMatch ? decodeURIComponent(stateMatch[1]) : "";
  const codeVerifier = verifierMatch ? decodeURIComponent(verifierMatch[1]) : "";

  if (!state || !expectedState || state !== expectedState || !codeVerifier) {
    return NextResponse.redirect(new URL("/?error=Invalid%20Google%20OAuth%20state.", url.origin));
  }

  const clientId = requiredEnv("GOOGLE_CLIENT_ID");
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_REDIRECT_URI || `${url.origin}/api/auth/google/callback`;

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

  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: tokenBody,
    cache: "no-store",
  });

  if (!tokenResponse.ok) {
    const errorPayload = (await tokenResponse.json().catch(() => null)) as
      | { error?: string; error_description?: string }
      | null;
    const details = errorPayload?.error_description || errorPayload?.error || "Failed to exchange Google token.";
    const shortDetails = details.slice(0, 180);
    console.error("Google token exchange failed:", errorPayload);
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

  await writeSession(
    {
      accessToken: tokenPayload.access_token,
      refreshToken: tokenPayload.refresh_token,
      expiresAt: Date.now() + tokenPayload.expires_in * 1000,
      tokenType: tokenPayload.token_type || "Bearer",
      scope: tokenPayload.scope,
      accountEmail: profile.accountEmail,
      accountName: profile.accountName,
    },
    "gmail",
  );

  const response = NextResponse.redirect(new URL("/", url.origin));
  response.cookies.set("google_oauth_state", "", {
    path: "/",
    maxAge: 0,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
  response.cookies.set("google_oauth_code_verifier", "", {
    path: "/",
    maxAge: 0,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
  return response;
}
