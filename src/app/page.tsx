import Dashboard from "@/app/dashboard";
import { readSession } from "@/lib/session";

type PageProps = {
  searchParams: Promise<{
    error?: string;
  }>;
};

export default async function HomePage({ searchParams }: PageProps) {
  const [outlookSession, gmailSession, params] = await Promise.all([
    readSession("outlook"),
    readSession("gmail"),
    searchParams,
  ]);
  const connected = Boolean(outlookSession?.accessToken || gmailSession?.accessToken);
  const authError = params.error ? decodeURIComponent(params.error) : undefined;

  return (
    <Dashboard
      connected={connected}
      authError={authError}
      outlookConnected={Boolean(outlookSession?.accessToken)}
      outlookEmail={outlookSession?.accountEmail}
      outlookName={outlookSession?.accountName}
      gmailConnected={Boolean(gmailSession?.accessToken)}
      gmailEmail={gmailSession?.accountEmail}
      gmailName={gmailSession?.accountName}
    />
  );
}
