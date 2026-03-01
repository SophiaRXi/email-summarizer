import { NextResponse } from "next/server";
import { fetchSenderEmailSummaries as fetchOutlookSenderEmailSummaries } from "@/lib/graph";
import { fetchSenderEmailSummaries as fetchGmailSenderEmailSummaries } from "@/lib/gmail";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const provider = url.searchParams.get("provider") === "gmail" ? "gmail" : "outlook";
  const sender = url.searchParams.get("sender")?.trim().toLowerCase();

  if (!sender) {
    return NextResponse.json({ error: "Missing sender email." }, { status: 400 });
  }

  try {
    const emails =
      provider === "gmail"
        ? await fetchGmailSenderEmailSummaries(sender)
        : await fetchOutlookSenderEmailSummaries(sender);
    return NextResponse.json({ emails }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    const isAuthError =
      message.includes("Not connected") ||
      message.includes("refresh token") ||
      message.includes("Missing required environment variable");

    return NextResponse.json({ error: message }, { status: isAuthError ? 401 : 500 });
  }
}
