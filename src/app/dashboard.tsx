"use client";

import { useEffect, useMemo, useState } from "react";

type SenderSummary = {
  email: string;
  name: string;
  count: number;
};

type SummaryResponse = {
  totalEmails: number;
  senders: SenderSummary[];
};

type SenderEmailSummary = {
  subject: string;
  receivedAt: string;
  summary: string;
  fullText: string;
};

type DashboardProps = {
  connected: boolean;
  authError?: string;
  outlookConnected: boolean;
  outlookEmail?: string;
  outlookName?: string;
  gmailConnected: boolean;
  gmailEmail?: string;
  gmailName?: string;
};

type Provider = "outlook" | "gmail";
type Theme = "dark" | "light";

export default function Dashboard({
  connected,
  authError,
  outlookConnected,
  outlookEmail,
  outlookName,
  gmailConnected,
  gmailEmail,
  gmailName,
}: DashboardProps) {
  const [summary, setSummary] = useState<SummaryResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isSenderLoading, setIsSenderLoading] = useState(false);
  const [error, setError] = useState<string | null>(authError || null);
  const [provider, setProvider] = useState<Provider>("outlook");
  const [selectedSender, setSelectedSender] = useState<SenderSummary | null>(null);
  const [senderEmails, setSenderEmails] = useState<SenderEmailSummary[]>([]);
  const [expandedEmails, setExpandedEmails] = useState<Record<string, boolean>>({});
  const [theme, setTheme] = useState<Theme>("dark");

  const topSenders = useMemo(() => summary?.senders.slice(0, 10) ?? [], [summary]);

  useEffect(() => {
    const storedTheme = window.localStorage.getItem("email-summary-theme");
    const initialTheme: Theme = storedTheme === "light" ? "light" : "dark";
    setTheme(initialTheme);
    document.documentElement.setAttribute("data-theme", initialTheme);
  }, []);

  async function fetchSummary() {
    setError(null);
    setIsLoading(true);

    try {
      const response = await fetch(`/api/email-summary?provider=${provider}`, { method: "GET" });
      const payload = (await response.json()) as SummaryResponse | { error: string };

      if (!response.ok) {
        const message = "error" in payload ? payload.error : "Could not fetch summary.";
        setError(message);
        setSummary(null);
        setSelectedSender(null);
        setSenderEmails([]);
        setExpandedEmails({});
        return;
      }

      setSummary(payload as SummaryResponse);
      setSelectedSender(null);
      setSenderEmails([]);
      setExpandedEmails({});
    } catch {
      setError("Network error while fetching summary.");
      setSummary(null);
    } finally {
      setIsLoading(false);
    }
  }

  async function fetchSenderSummaries(sender: SenderSummary) {
    setError(null);
    setIsSenderLoading(true);
    setSelectedSender(sender);

    try {
      const response = await fetch(`/api/sender-emails?provider=${provider}&sender=${encodeURIComponent(sender.email)}`, {
        method: "GET",
      });
      const payload = (await response.json()) as { emails?: SenderEmailSummary[]; error?: string };

      if (!response.ok) {
        setError(payload.error || "Could not fetch sender email summaries.");
        setSenderEmails([]);
        return;
      }

      setSenderEmails(payload.emails ?? []);
      setExpandedEmails({});
    } catch {
      setError("Network error while fetching sender email summaries.");
      setSenderEmails([]);
    } finally {
      setIsSenderLoading(false);
    }
  }

  function toggleExpanded(key: string) {
    setExpandedEmails((current) => ({ ...current, [key]: !current[key] }));
  }

  function toggleTheme() {
    const nextTheme: Theme = theme === "dark" ? "light" : "dark";
    setTheme(nextTheme);
    document.documentElement.setAttribute("data-theme", nextTheme);
    window.localStorage.setItem("email-summary-theme", nextTheme);
  }

  return (
    <main className="container">
      <h1>Email Daily Summary</h1>
      <p className="subtitle">
        Connect Outlook and/or Gmail, then fetch today&apos;s sender breakdown for the selected provider.
      </p>

      <div className="actions">
        <label className="providerLabel" htmlFor="provider-select">
          Provider
        </label>
        <select
          id="provider-select"
          className="providerSelect"
          value={provider}
          onChange={(event) => setProvider(event.target.value as Provider)}
        >
          <option value="outlook">Outlook</option>
          <option value="gmail">Gmail</option>
        </select>
        <button
          className="button primary"
          type="button"
          onClick={fetchSummary}
          disabled={!(provider === "outlook" ? outlookConnected : gmailConnected) || isLoading}
        >
          {isLoading ? "Fetching..." : "Fetch Today Summary"}
        </button>
        <button className="button tertiary" type="button" onClick={toggleTheme}>
          {theme === "dark" ? "Light mode" : "Dark mode"}
        </button>
      </div>

      <div className="providerGrid">
        <section className="card">
          <h2>Outlook</h2>
          <p className={outlookConnected ? "status connected" : "status disconnected"}>
            {outlookConnected
              ? `Connected${outlookEmail ? ` as ${outlookName || outlookEmail} (${outlookEmail})` : ""}`
              : "Not connected"}
          </p>
          <div className="actions providerActions">
            <a className="button" href="/api/auth/login">
              Connect Outlook
            </a>
            <a className="button secondary" href="/api/auth/logout">
              Disconnect Outlook
            </a>
          </div>
        </section>

        <section className="card">
          <h2>Gmail</h2>
          <p className={gmailConnected ? "status connected" : "status disconnected"}>
            {gmailConnected ? `Connected${gmailEmail ? ` as ${gmailName || gmailEmail} (${gmailEmail})` : ""}` : "Not connected"}
          </p>
          <div className="actions providerActions">
            <a className="button" href="/api/auth/google/login">
              Connect Gmail
            </a>
            <a className="button secondary" href="/api/auth/google/logout">
              Disconnect Gmail
            </a>
          </div>
        </section>
      </div>

      <p className={connected ? "status connected" : "status disconnected"}>
        {connected ? "At least one provider is connected." : "No providers connected yet."}
      </p>

      {error ? <p className="error">Error: {error}</p> : null}

      <section className="card">
        <h2>Total Emails Today ({provider === "outlook" ? "Outlook" : "Gmail"})</h2>
        <p className="total">{summary?.totalEmails ?? 0}</p>
      </section>

      <section className="card">
        <h2>Top Senders</h2>
        {topSenders.length === 0 ? (
          <p className="empty">No sender data yet. Connect Outlook and fetch your summary.</p>
        ) : (
          <ul className="senderList">
            {topSenders.map((sender) => (
              <li key={sender.email} className="senderItem">
                <button className="senderButton" type="button" onClick={() => fetchSenderSummaries(sender)}>
                  <span className="senderName">{sender.name}</span>
                  <span className="senderEmail">{sender.email}</span>
                </button>
                <span className="count">{sender.count}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <h2>Sender Email Snapshots</h2>
        {!selectedSender ? (
          <p className="empty">Click a sender above to view one-sentence summaries from today&apos;s emails.</p>
        ) : isSenderLoading ? (
          <p className="empty">Loading summaries for {selectedSender.name}...</p>
        ) : senderEmails.length === 0 ? (
          <p className="empty">No messages found for {selectedSender.name} today.</p>
        ) : (
          <ul className="messageList">
            {senderEmails.map((email, index) => (
              <li key={`${email.subject}-${email.receivedAt}-${index}`} className="messageItem">
                <p className="messageSubject">{email.subject}</p>
                <p className="messageMeta">{new Date(email.receivedAt).toLocaleString()}</p>
                <p className="messageSummary">{email.summary}</p>
                <button
                  className="readMoreButton"
                  type="button"
                  onClick={() => toggleExpanded(`${email.subject}-${email.receivedAt}-${index}`)}
                >
                  {expandedEmails[`${email.subject}-${email.receivedAt}-${index}`] ? "Show less" : "Read more"}
                </button>
                {expandedEmails[`${email.subject}-${email.receivedAt}-${index}`] ? (
                  <p className="messageFullText">{email.fullText}</p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
