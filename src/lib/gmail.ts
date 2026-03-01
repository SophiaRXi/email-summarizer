import { readSession, writeSession, type AuthSession } from "@/lib/session";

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

async function googleApiErrorMessage(response: Response, fallback: string): Promise<string> {
  const payload = (await response.json().catch(() => null)) as
    | {
        error?:
          | {
              code?: number;
              message?: string;
            }
          | string;
      }
    | null;

  if (payload?.error && typeof payload.error === "object") {
    const code = payload.error.code ? ` (${payload.error.code})` : "";
    const message = payload.error.message || fallback;
    return `${fallback}${code}: ${message}`;
  }

  if (typeof payload?.error === "string") {
    return `${fallback}: ${payload.error}`;
  }

  return `${fallback} (HTTP ${response.status})`;
}

async function refreshAccessToken(session: AuthSession): Promise<AuthSession> {
  if (!session.refreshToken) {
    throw new Error("Missing Gmail refresh token. Please sign in again.");
  }

  const clientId = requiredEnv("GOOGLE_CLIENT_ID");
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const body = new URLSearchParams({
    client_id: clientId,
    grant_type: "refresh_token",
    refresh_token: session.refreshToken,
  });
  if (clientSecret) {
    body.set("client_secret", clientSecret);
  }

  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    cache: "no-store",
  });

  if (!tokenResponse.ok) {
    throw new Error(await googleApiErrorMessage(tokenResponse, "Could not refresh Google access token"));
  }

  const payload = (await tokenResponse.json()) as {
    access_token: string;
    expires_in: number;
    token_type: string;
    scope?: string;
  };

  const refreshed: AuthSession = {
    accessToken: payload.access_token,
    refreshToken: session.refreshToken,
    expiresAt: Date.now() + payload.expires_in * 1000,
    tokenType: payload.token_type || "Bearer",
    scope: payload.scope,
    accountEmail: session.accountEmail,
    accountName: session.accountName,
  };
  await writeSession(refreshed, "gmail");
  return refreshed;
}

async function getValidAccessToken(): Promise<string> {
  const session = await readSession("gmail");
  if (!session) {
    throw new Error("Not connected to Gmail.");
  }

  const isExpiringSoon = session.expiresAt <= Date.now() + 30_000;
  if (!isExpiringSoon) {
    return session.accessToken;
  }

  const refreshed = await refreshAccessToken(session);
  return refreshed.accessToken;
}

function parseFromHeader(fromHeader: string): { email: string; name: string } {
  const trimmed = fromHeader.trim();
  const match = trimmed.match(/^(.*)<([^>]+)>$/);
  if (!match) {
    const email = trimmed.toLowerCase();
    return { email, name: trimmed };
  }

  const name = match[1].trim().replace(/^"|"$/g, "");
  const email = match[2].trim().toLowerCase();
  return {
    email,
    name: name || email,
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

function decodeBase64Url(data: string): string {
  const normalized = data.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  return Buffer.from(padded, "base64").toString("utf8");
}

type GmailPayloadPart = {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPayloadPart[];
};

function extractTextParts(part: GmailPayloadPart | undefined): string[] {
  if (!part) {
    return [];
  }

  const ownData = part.body?.data ? decodeBase64Url(part.body.data) : "";
  const ownText =
    part.mimeType?.startsWith("text/plain") || part.mimeType?.startsWith("text/html") ? ownData : "";

  const nested = (part.parts || []).flatMap((subPart) => extractTextParts(subPart));
  return [ownText, ...nested].filter(Boolean);
}

export async function fetchDailySummary(): Promise<DailySummary> {
  const token = await getValidAccessToken();
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const afterUnix = Math.floor(startOfDay.getTime() / 1000);

  let pageToken = "";
  let totalEmails = 0;
  const senderMap = new Map<string, { email: string; name: string; count: number }>();

  do {
    const listUrl = new URL("https://gmail.googleapis.com/gmail/v1/users/me/messages");
    listUrl.searchParams.set("q", `after:${afterUnix}`);
    listUrl.searchParams.set("maxResults", "100");
    if (pageToken) {
      listUrl.searchParams.set("pageToken", pageToken);
    }

    const listResponse = await fetch(listUrl, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (!listResponse.ok) {
      throw new Error(await googleApiErrorMessage(listResponse, "Failed to fetch messages from Gmail"));
    }

    const listPayload = (await listResponse.json()) as {
      messages?: Array<{ id: string }>;
      nextPageToken?: string;
    };
    const messageIds = listPayload.messages ?? [];
    totalEmails += messageIds.length;

    for (const message of messageIds) {
      const detailUrl = new URL(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(message.id)}`,
      );
      detailUrl.searchParams.set("format", "metadata");
      detailUrl.searchParams.set("metadataHeaders", "From");

      const detailResponse = await fetch(detailUrl, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      if (!detailResponse.ok) {
        continue;
      }

      const detailPayload = (await detailResponse.json()) as {
        payload?: {
          headers?: Array<{ name?: string; value?: string }>;
        };
      };
      const headers = detailPayload.payload?.headers ?? [];
      const fromHeader = headers.find((header) => (header.name || "").toLowerCase() === "from")?.value;
      if (!fromHeader) {
        continue;
      }

      const parsed = parseFromHeader(fromHeader);
      const current = senderMap.get(parsed.email);
      if (!current) {
        senderMap.set(parsed.email, {
          email: parsed.email,
          name: parsed.name,
          count: 1,
        });
      } else {
        current.count += 1;
      }
    }

    pageToken = listPayload.nextPageToken || "";
  } while (pageToken);

  const senders = [...senderMap.values()].sort((a, b) => b.count - a.count || a.email.localeCompare(b.email));
  return {
    totalEmails,
    senders,
  };
}

export async function fetchSenderEmailSummaries(senderEmail: string): Promise<SenderEmailSummary[]> {
  const token = await getValidAccessToken();
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const afterUnix = Math.floor(startOfDay.getTime() / 1000);

  const listUrl = new URL("https://gmail.googleapis.com/gmail/v1/users/me/messages");
  listUrl.searchParams.set("q", `after:${afterUnix} from:${senderEmail}`);
  listUrl.searchParams.set("maxResults", "5");

  const listResponse = await fetch(listUrl, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (!listResponse.ok) {
    throw new Error(await googleApiErrorMessage(listResponse, "Failed to fetch sender messages from Gmail"));
  }

  const listPayload = (await listResponse.json()) as {
    messages?: Array<{ id: string }>;
  };
  const messageIds = listPayload.messages ?? [];
  const results: SenderEmailSummary[] = [];

  for (const message of messageIds) {
    const detailUrl = new URL(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(message.id)}`,
    );
    detailUrl.searchParams.set("format", "full");

    const detailResponse = await fetch(detailUrl, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (!detailResponse.ok) {
      continue;
    }

    const detailPayload = (await detailResponse.json()) as {
      snippet?: string;
      internalDate?: string;
      payload?: {
        headers?: Array<{ name?: string; value?: string }>;
        mimeType?: string;
        body?: { data?: string };
        parts?: GmailPayloadPart[];
      };
    };
    const headers = detailPayload.payload?.headers ?? [];
    const subject = headers.find((header) => (header.name || "").toLowerCase() === "subject")?.value || "(No subject)";
    const receivedDate = detailPayload.internalDate
      ? new Date(Number(detailPayload.internalDate)).toISOString()
      : new Date().toISOString();

    const rawFullText = extractTextParts(detailPayload.payload).join("\n");
    const fullText = normalizeText(rawFullText || detailPayload.snippet || "");
    results.push({
      subject: subject.trim(),
      receivedAt: receivedDate,
      summary: toOneSentence(detailPayload.snippet || fullText),
      fullText: fullText || "No preview available.",
    });
  }

  return results;
}
