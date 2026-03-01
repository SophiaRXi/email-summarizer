import { NextResponse } from "next/server";
import { fetchDailySummary as fetchOutlookDailySummary } from "@/lib/graph";
import { fetchDailySummary as fetchGmailDailySummary } from "@/lib/gmail";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const provider = url.searchParams.get("provider") === "gmail" ? "gmail" : "outlook";

  try {
    const summary = provider === "gmail" ? await fetchGmailDailySummary() : await fetchOutlookDailySummary();
    return NextResponse.json(summary, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    const isAuthError =
      message.includes("Not connected") ||
      message.includes("refresh token") ||
      message.includes("Missing required environment variable");

    return NextResponse.json(
      { error: message },
      {
        status: isAuthError ? 401 : 500,
      },
    );
  }
}
