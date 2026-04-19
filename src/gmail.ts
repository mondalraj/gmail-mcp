import { google, gmail_v1 } from "googleapis";
import { OAuth2Client } from "google-auth-library";
import {
  EmailMetadata,
  EmailFull,
  NewsletterEmail,
  EmailListResult,
  NewsletterListResult,
  LabelInfo,
  ProfileInfo,
  CATEGORY_MAP,
} from "./types.js";

function getGmailClient(auth: OAuth2Client): gmail_v1.Gmail {
  return google.gmail({ version: "v1", auth });
}

function parseHeaders(
  headers: gmail_v1.Schema$MessagePartHeader[] | undefined
): { subject: string; from: string; date: string } {
  const result = { subject: "", from: "", date: "" };
  if (!headers) return result;

  for (const header of headers) {
    const name = header.name?.toLowerCase();
    const value = header.value || "";
    if (name === "subject") result.subject = value;
    else if (name === "from") result.from = value;
    else if (name === "date") result.date = value;
  }
  return result;
}

function categorizeEmail(labelIds: string[]): string {
  for (const labelId of labelIds) {
    if (labelId in CATEGORY_MAP) {
      return CATEGORY_MAP[labelId];
    }
  }
  // If no category label found, check for common system labels
  if (labelIds.includes("INBOX")) return "Primary";
  if (labelIds.includes("SENT")) return "Sent";
  if (labelIds.includes("DRAFT")) return "Draft";
  if (labelIds.includes("SPAM")) return "Spam";
  if (labelIds.includes("TRASH")) return "Trash";
  return "Uncategorized";
}

export async function getProfile(auth: OAuth2Client): Promise<ProfileInfo> {
  const gmail = getGmailClient(auth);
  const res = await gmail.users.getProfile({ userId: "me" });

  return {
    emailAddress: res.data.emailAddress || "",
    messagesTotal: res.data.messagesTotal || 0,
    threadsTotal: res.data.threadsTotal || 0,
    historyId: res.data.historyId || "",
  };
}

export async function listLabels(auth: OAuth2Client): Promise<LabelInfo[]> {
  const gmail = getGmailClient(auth);
  const res = await gmail.users.labels.list({ userId: "me" });

  const labels = res.data.labels || [];

  // Fetch detailed info for each label (list only returns id/name/type)
  const detailed = await Promise.all(
    labels.map(async (label) => {
      try {
        const detail = await gmail.users.labels.get({
          userId: "me",
          id: label.id!,
        });
        return {
          id: detail.data.id || "",
          name: detail.data.name || "",
          type: detail.data.type || "",
          messagesTotal: detail.data.messagesTotal || 0,
          messagesUnread: detail.data.messagesUnread || 0,
        };
      } catch {
        return {
          id: label.id || "",
          name: label.name || "",
          type: label.type || "",
          messagesTotal: 0,
          messagesUnread: 0,
        };
      }
    })
  );

  return detailed;
}

export async function listMessages(
  auth: OAuth2Client,
  options: {
    query?: string;
    labelIds?: string[];
    maxResults?: number;
    pageToken?: string;
  }
): Promise<EmailListResult> {
  const gmail = getGmailClient(auth);
  const defaultMax = parseInt(process.env.GMAIL_MAX_RESULTS || "20", 10);
  const maxResults = Math.min(options.maxResults || defaultMax, 100);

  const listParams: gmail_v1.Params$Resource$Users$Messages$List = {
    userId: "me",
    maxResults,
  };

  if (options.query) listParams.q = options.query;
  if (options.labelIds && options.labelIds.length > 0) {
    listParams.labelIds = options.labelIds;
  }
  if (options.pageToken) listParams.pageToken = options.pageToken;

  const res = await gmail.users.messages.list(listParams);

  const messages = res.data.messages || [];

  if (messages.length === 0) {
    return {
      emails: [],
      nextPageToken: undefined,
      resultSizeEstimate: res.data.resultSizeEstimate || 0,
    };
  }

  // Batch-fetch metadata for each message
  const emails: EmailMetadata[] = await Promise.all(
    messages.map(async (msg) => {
      const detail = await gmail.users.messages.get({
        userId: "me",
        id: msg.id!,
        format: "metadata",
        metadataHeaders: ["Subject", "From", "Date"],
      });

      const headers = parseHeaders(detail.data.payload?.headers);
      const labelIds = detail.data.labelIds || [];

      return {
        id: detail.data.id || "",
        threadId: detail.data.threadId || "",
        subject: headers.subject,
        from: headers.from,
        date: headers.date,
        labelIds,
        category: categorizeEmail(labelIds),
      };
    })
  );

  return {
    emails,
    nextPageToken: res.data.nextPageToken || undefined,
    resultSizeEstimate: res.data.resultSizeEstimate || 0,
  };
}

// --- Body parsing helpers ---

const MAX_BODY_LENGTH = 500;

function decodeBase64Url(data: string): string {
  const base64 = data.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(base64, "base64").toString("utf-8");
}

function extractBody(
  payload: gmail_v1.Schema$MessagePart | undefined
): { text: string; html: string } {
  const result = { text: "", html: "" };
  if (!payload) return result;

  // Single-part message (no parts array)
  if (!payload.parts && payload.body?.data) {
    const decoded = decodeBase64Url(payload.body.data);
    if (payload.mimeType === "text/plain") {
      result.text = decoded;
    } else if (payload.mimeType === "text/html") {
      result.html = decoded;
    }
    return result;
  }

  // Multi-part: recursively walk parts
  if (payload.parts) {
    for (const part of payload.parts) {
      if (part.mimeType === "text/plain" && part.body?.data && !result.text) {
        result.text = decodeBase64Url(part.body.data);
      } else if (
        part.mimeType === "text/html" &&
        part.body?.data &&
        !result.html
      ) {
        result.html = decodeBase64Url(part.body.data);
      } else if (
        part.mimeType?.startsWith("multipart/") &&
        part.parts
      ) {
        // Nested multipart (e.g., multipart/alternative inside multipart/mixed)
        const nested = extractBody(part);
        if (!result.text && nested.text) result.text = nested.text;
        if (!result.html && nested.html) result.html = nested.html;
      }
    }
  }

  return result;
}

// --- Get a single email with full content ---

export async function getMessage(
  auth: OAuth2Client,
  messageId: string
): Promise<EmailFull> {
  const gmail = getGmailClient(auth);
  const res = await gmail.users.messages.get({
    userId: "me",
    id: messageId,
    format: "full",
  });

  const headers = parseHeaders(res.data.payload?.headers);
  const labelIds = res.data.labelIds || [];
  const { text, html } = extractBody(res.data.payload);

  return {
    id: res.data.id || "",
    threadId: res.data.threadId || "",
    subject: headers.subject,
    from: headers.from,
    date: headers.date,
    labelIds,
    category: categorizeEmail(labelIds),
    body: (text || html).slice(0, MAX_BODY_LENGTH),
    snippet: res.data.snippet || "",
  };
}

// --- Extract newsletter "View on web" URL from body text ---

const NEWSLETTER_URL_PATTERN = /View this post on the web at\s+(https?:\/\/\S+)/i;

function extractNewsletterUrl(body: string): string | undefined {
  const match = body.match(NEWSLETTER_URL_PATTERN);
  return match ? match[1] : undefined;
}

// --- List newsletters with full content ---

export async function listNewsletters(
  auth: OAuth2Client,
  options: {
    query?: string;
    maxResults?: number;
    pageToken?: string;
  }
): Promise<NewsletterListResult> {
  const gmail = getGmailClient(auth);
  const defaultMax = parseInt(process.env.GMAIL_MAX_RESULTS || "20", 10);
  const maxResults = Math.min(options.maxResults || defaultMax, 100);

  // Build query: always filter by Newsletter label, append user query
  const parts: string[] = ["label:Newsletter"];
  if (options.query) parts.push(options.query);
  const q = parts.join(" ");

  const listParams: gmail_v1.Params$Resource$Users$Messages$List = {
    userId: "me",
    maxResults,
    q,
  };
  if (options.pageToken) listParams.pageToken = options.pageToken;

  const res = await gmail.users.messages.list(listParams);
  const messages = res.data.messages || [];

  if (messages.length === 0) {
    return {
      newsletters: [],
      nextPageToken: undefined,
      resultSizeEstimate: res.data.resultSizeEstimate || 0,
    };
  }

  // Fetch full content for each newsletter and extract URL
  const newsletters: NewsletterEmail[] = await Promise.all(
    messages.map(async (msg) => {
      const g = getGmailClient(auth);
      const raw = await g.users.messages.get({
        userId: "me",
        id: msg.id!,
        format: "full",
      });

      const headers = parseHeaders(raw.data.payload?.headers);
      const labelIds = raw.data.labelIds || [];
      const { text, html } = extractBody(raw.data.payload);
      const fullBody = text || html;
      const newsletterUrl = extractNewsletterUrl(fullBody);

      return {
        id: raw.data.id || "",
        threadId: raw.data.threadId || "",
        subject: headers.subject,
        from: headers.from,
        date: headers.date,
        labelIds,
        category: categorizeEmail(labelIds),
        body: fullBody.slice(0, MAX_BODY_LENGTH),
        snippet: raw.data.snippet || "",
        newsletterUrl,
      };
    })
  );

  return {
    newsletters,
    nextPageToken: res.data.nextPageToken || undefined,
    resultSizeEstimate: res.data.resultSizeEstimate || 0,
  };
}
