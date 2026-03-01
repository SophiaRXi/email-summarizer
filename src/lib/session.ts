import { cookies } from "next/headers";

export type AuthProvider = "outlook" | "gmail";

export type AuthSession = {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  tokenType: string;
  scope?: string;
  accountEmail?: string;
  accountName?: string;
};

const COOKIE_NAMES: Record<AuthProvider, string> = {
  outlook: "outlook_session",
  gmail: "gmail_session",
};
const THIRTY_DAYS_IN_SECONDS = 60 * 60 * 24 * 30;

function encodeSession(session: AuthSession): string {
  return Buffer.from(JSON.stringify(session), "utf8").toString("base64url");
}

function decodeSession(rawValue: string): AuthSession | null {
  try {
    const decoded = Buffer.from(rawValue, "base64url").toString("utf8");
    const parsed = JSON.parse(decoded) as Partial<AuthSession>;

    if (!parsed.accessToken || !parsed.expiresAt || !parsed.tokenType) {
      return null;
    }

    return {
      accessToken: parsed.accessToken,
      refreshToken: parsed.refreshToken,
      expiresAt: parsed.expiresAt,
      tokenType: parsed.tokenType,
      scope: parsed.scope,
      accountEmail: parsed.accountEmail,
      accountName: parsed.accountName,
    };
  } catch {
    return null;
  }
}

export async function readSession(provider: AuthProvider = "outlook"): Promise<AuthSession | null> {
  const cookieStore = await cookies();
  const cookieValue = cookieStore.get(COOKIE_NAMES[provider])?.value;

  if (!cookieValue) {
    return null;
  }

  return decodeSession(cookieValue);
}

export async function writeSession(session: AuthSession, provider: AuthProvider = "outlook"): Promise<void> {
  const cookieStore = await cookies();

  cookieStore.set(COOKIE_NAMES[provider], encodeSession(session), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: THIRTY_DAYS_IN_SECONDS,
  });
}

export async function clearSession(provider: AuthProvider = "outlook"): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(COOKIE_NAMES[provider], "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}
