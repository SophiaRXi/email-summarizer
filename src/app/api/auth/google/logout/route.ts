import { NextResponse } from "next/server";
import { clearSession } from "@/lib/session";

export async function GET(request: Request) {
  await clearSession("gmail");
  const url = new URL(request.url);
  return NextResponse.redirect(new URL("/", url.origin));
}
