import { readSession, writeSession, type AuthSession } from "@/lib/session";

type GraphEmailAddress = {
  name?: string;
  address?: string;
};

type GraphMessage = {
  receivedDateTime: string;
  from?: {
    emailAddress?: GraphEmailAddress;
  };
};

export type SenderSummary = {
  email: string;
  name: string;
  count: number;
};

export type DailySummary = {
  totalEmails: number;
  senders: SenderSummary[];
};

export type SenderEmailSummary = {
  subject: string;
  receivedAt: string;
  summary: string;
  fullText: string;
};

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

async function refreshAccessToken(session: AuthSession): Promise<AuthSession> {
  if (!session.refreshToken) {
    throw new Error("Missing refresh token. Please sign in again.");
  }

  const clientId = requiredEnv("MICROSOFT_CLIENT_ID");
  const clientSecret = process.env.MICROSOFT_CLIENT_SECRET;

  const body = new URLSearchParams({
    client_id: clientId,
    grant_type: "refresh_token",
    refresh_token: session.refreshToken,
    scope: process.env.MICROSOFT_SCOPES || "Mail.Read offline_access openid profile email",
  });
  if (clientSecret) {
    body.set("client_secret", clientSecret);
  }

  const tokenResponse = await fetch(`${buildAuthorityBase()}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    cache: "no-store",
  });

  if (!tokenResponse.ok) {
    throw new Error("Could not refresh Microsoft access token.");
  }

  const tokenPayload = (await tokenResponse.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    token_type: string;
    scope?: string;
  };

  const refreshedSession: AuthSession = {
    accessToken: tokenPayload.access_token,
    refreshToken: tokenPayload.refresh_token || session.refreshToken,
    expiresAt: Date.now() + tokenPayload.expires_in * 1000,
    tokenType: tokenPayload.token_type || "Bearer",
    scope: tokenPayload.scope,
  };

  await writeSession(refreshedSession, "outlook");
  return refreshedSession;
}

export async function getValidAccessToken(): Promise<string> {
  const session = await readSession("outlook");
  if (!session) {
    throw new Error("Not connected to Outlook.");
  }

  const isExpiringSoon = session.expiresAt <= Date.now() + 30_000;
  if (!isExpiringSoon) {
    return session.accessToken;
  }

  const refreshed = await refreshAccessToken(session);
  return refreshed.accessToken;
}

export async function fetchDailySummary(): Promise<DailySummary> {
  const token = await getValidAccessToken();

  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const endOfNow = new Date();

  const startIso = startOfDay.toISOString();
  const endIso = endOfNow.toISOString();

  const select = "$select=from,receivedDateTime";
  const top = "$top=50";
  const orderBy = "$orderby=receivedDateTime desc";
  const filter = `$filter=receivedDateTime ge ${startIso} and receivedDateTime le ${endIso}`;
  let nextUrl =
    `https://graph.microsoft.com/v1.0/me/messages?${select}&${top}&${orderBy}&${filter}`;

  let totalEmails = 0;
  const senderMap = new Map<string, { email: string; name: string; count: number; lastSeen: number }>();

  while (nextUrl) {
    const response = await fetch(nextUrl, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error("Failed to fetch emails from Microsoft Graph.");
    }

    const payload = (await response.json()) as {
      value?: GraphMessage[];
      "@odata.nextLink"?: string;
    };

    const messages = payload.value ?? [];
    totalEmails += messages.length;

    for (const message of messages) {
      const sender = message.from?.emailAddress;
      const senderEmail = sender?.address?.trim().toLowerCase() || "unknown@unknown";
      const senderName = sender?.name?.trim() || senderEmail;
      const receivedAt = Date.parse(message.receivedDateTime || "");

      const current = senderMap.get(senderEmail);
      if (!current) {
        senderMap.set(senderEmail, {
          email: senderEmail,
          name: senderName,
          count: 1,
          lastSeen: Number.isNaN(receivedAt) ? 0 : receivedAt,
        });
        continue;
      }

      current.count += 1;
      if (!Number.isNaN(receivedAt) && receivedAt >= current.lastSeen) {
        current.lastSeen = receivedAt;
        current.name = senderName;
      }
    }

    nextUrl = payload["@odata.nextLink"] || "";
  }

  const senders = [...senderMap.values()]
    .sort((a, b) => b.count - a.count || a.email.localeCompare(b.email))
    .map(({ email, name, count }) => ({ email, name, count }));

  return {
    totalEmails,
    senders,
  };
}

function toOneSentence(input: string): string {
  const cleaned = input.replace(/\s+/g, " ").trim();
  if (!cleaned) {
    return "No preview available.";
  }

  const sentenceMatch = cleaned.match(/^(.+?[.!?])(\s|$)/);
  const firstSentence = sentenceMatch ? sentenceMatch[1] : cleaned;
  return firstSentence.length > 200 ? `${firstSentence.slice(0, 197)}...` : firstSentence;
}

function normalizeText(input: string): string {
  const decodeNamed = (value: string): string =>
    value
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, "\"")
      .replace(/&#39;/gi, "'")
      .replace(/&apos;/gi, "'");

  const decodeNumeric = (value: string): string =>
    value
      .replace(/&#(\d+);/g, (_match, dec) => String.fromCodePoint(Number(dec)))
      .replace(/&#x([0-9a-f]+);/gi, (_match, hex) => String.fromCodePoint(Number.parseInt(hex, 16)));

  let text = input;
  // Decode entities twice because some providers return doubly-encoded content.
  for (let i = 0; i < 2; i += 1) {
    text = decodeNumeric(decodeNamed(text));
  }

  const normalized = text
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<(br|\/p|\/div|\/li|\/tr|p|div|li|tr|h1|h2|h3|h4|h5|h6)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/https?:\/\/\S+/gi, "[link]")
    .replace(/\r\n/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const noisyLinePattern =
    /(view (in|on) (browser|web)|download( the)? app|unsubscribe|manage preferences|privacy policy|terms( of use| and conditions)?|all rights reserved|this email was sent)/i;

  const cleanedLines = normalized
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .filter((line) => !noisyLinePattern.test(line));

  let cleaned = cleanedLines.join("\n");
  if (!cleaned.includes("\n")) {
    const sentences = cleaned.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [cleaned];
    const paragraphs: string[] = [];
    for (let i = 0; i < sentences.length; i += 2) {
      paragraphs.push(`${sentences[i]}${sentences[i + 1] || ""}`.trim());
    }
    cleaned = paragraphs.join("\n\n");
  }

  return cleaned.replace(/\n{3,}/g, "\n\n").trim();
}

export async function fetchSenderEmailSummaries(senderEmail: string): Promise<SenderEmailSummary[]> {
  const token = await getValidAccessToken();

  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const endOfNow = new Date();
  const startIso = startOfDay.toISOString();
  const endIso = endOfNow.toISOString();

  const select = "$select=subject,bodyPreview,body,receivedDateTime,from";
  const top = "$top=50";
  const orderBy = "$orderby=receivedDateTime desc";
  const filter = `$filter=receivedDateTime ge ${startIso} and receivedDateTime le ${endIso}`;
  let nextUrl =
    `https://graph.microsoft.com/v1.0/me/messages?${select}&${top}&${orderBy}&${filter}`;

  const target = senderEmail.trim().toLowerCase();
  const results: SenderEmailSummary[] = [];

  while (nextUrl && results.length < 5) {
    const response = await fetch(nextUrl, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (!response.ok) {
      throw new Error("Failed to fetch sender messages from Outlook.");
    }

    const payload = (await response.json()) as {
      value?: Array<{
        subject?: string;
        bodyPreview?: string;
        body?: { content?: string };
        receivedDateTime?: string;
        from?: { emailAddress?: { address?: string } };
      }>;
      "@odata.nextLink"?: string;
    };

    const messages = payload.value ?? [];
    for (const message of messages) {
      const fromEmail = message.from?.emailAddress?.address?.trim().toLowerCase() || "";
      if (fromEmail !== target) {
        continue;
      }

      const fullText = normalizeText(message.body?.content || message.bodyPreview || "");
      results.push({
        subject: (message.subject || "(No subject)").trim(),
        receivedAt: message.receivedDateTime || new Date().toISOString(),
        summary: toOneSentence(message.bodyPreview || fullText),
        fullText: fullText || "No preview available.",
      });

      if (results.length >= 5) {
        break;
      }
    }

    nextUrl = payload["@odata.nextLink"] || "";
  }

  return results;
}
