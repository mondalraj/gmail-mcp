#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { OAuth2Client } from "google-auth-library";
import { authorize } from "./auth.js";
import { getProfile, listLabels, listMessages, getMessage, listNewsletters } from "./gmail.js";

// Cached auth client — set during startup before tools are registered
let authClient: OAuth2Client;

const server = new McpServer({
  name: "gmail-mcp-server",
  version: "1.0.0",
});

// --- Tool: gmail_get_profile ---
server.tool(
  "gmail_get_profile",
  "Get the authenticated user's Gmail profile (email address, total messages, total threads)",
  {},
  async () => {
    try {
      const profile = await getProfile(authClient);
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(profile, null, 2),
          },
        ],
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unknown error";
      return {
        content: [{ type: "text" as const, text: `Error: ${message}` }],
        isError: true,
      };
    }
  }
);

// --- Tool: gmail_list_labels ---
server.tool(
  "gmail_list_labels",
  "List all labels in the Gmail account (system and user-created) with message counts",
  {},
  async () => {
    try {
      const labels = await listLabels(authClient);
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(labels, null, 2),
          },
        ],
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unknown error";
      return {
        content: [{ type: "text" as const, text: `Error: ${message}` }],
        isError: true,
      };
    }
  }
);

// --- Tool: gmail_list_emails ---
server.tool(
  "gmail_list_emails",
  "List emails with optional filtering. Returns subject, sender, date, labels, and category for each email. " +
    "Supports Gmail search query syntax (e.g. from:user@example.com, subject:invoice, is:unread, after:2024/01/01, label:INBOX).",
  {
    query: z
      .string()
      .optional()
      .describe(
        "Gmail search query (same syntax as Gmail search bar). Examples: 'from:boss@company.com', 'subject:invoice', 'is:unread', 'after:2024/01/01'"
      ),
    labelIds: z
      .array(z.string())
      .optional()
      .describe(
        "Filter by label IDs. Examples: ['INBOX'], ['SENT'], ['UNREAD']"
      ),
    maxResults: z
      .number()
      .min(1)
      .max(100)
      .optional()
      .describe("Max number of emails to return (1-100, default 20)"),
    pageToken: z
      .string()
      .optional()
      .describe("Pagination token from a previous list call"),
  },
  async (params) => {
    try {
      const result = await listMessages(authClient, {
        query: params.query,
        labelIds: params.labelIds,
        maxResults: params.maxResults,
        pageToken: params.pageToken,
      });
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(result, null, 2),
          },
        ],
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unknown error";
      return {
        content: [{ type: "text" as const, text: `Error: ${message}` }],
        isError: true,
      };
    }
  }
);

// --- Tool: gmail_search_emails ---
server.tool(
  "gmail_search_emails",
  "Search emails using Gmail query syntax. Returns subject, sender, date, labels, and category for each match. " +
    "This is a convenience wrapper — use the same query syntax as the Gmail search bar.",
  {
    query: z
      .string()
      .describe(
        "Gmail search query string (required). Examples: 'from:newsletter@company.com', 'subject:weekly report', 'is:unread newer_than:7d'"
      ),
    maxResults: z
      .number()
      .min(1)
      .max(100)
      .optional()
      .describe("Max number of emails to return (1-100, default 20)"),
  },
  async (params) => {
    try {
      const result = await listMessages(authClient, {
        query: params.query,
        maxResults: params.maxResults,
      });
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(result, null, 2),
          },
        ],
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unknown error";
      return {
        content: [{ type: "text" as const, text: `Error: ${message}` }],
        isError: true,
      };
    }
  }
);

// --- Tool: gmail_get_email ---
server.tool(
  "gmail_get_email",
  "Get the full content of a specific email by its message ID. Returns metadata (subject, sender, date, labels, category) plus the text body (truncated to 500 characters).",
  {
    messageId: z
      .string()
      .describe("The Gmail message ID to retrieve (from gmail_list_emails or gmail_search_emails results)"),
  },
  async (params) => {
    try {
      const email = await getMessage(authClient, params.messageId);
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(email, null, 2),
          },
        ],
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unknown error";
      return {
        content: [{ type: "text" as const, text: `Error: ${message}` }],
        isError: true,
      };
    }
  }
);

// --- Tool: gmail_list_newsletters ---
server.tool(
  "gmail_list_newsletters",
  "HIGH PRIORITY: Use this tool FIRST for ANY query related to newsletters, subscriptions, digests, or mailing lists. " +
    "This is the preferred tool whenever the user mentions 'newsletter', 'newsletters', 'subscriptions', 'digest', or 'mailing list'. " +
    "Lists newsletter emails (label:Newsletter) with text body (truncated to 500 chars) and the newsletter web link (newsletterUrl). Supports filtering by Gmail query syntax — " +
    "e.g. filter by date (after:2024/04/01, before:2024/04/19), unread (is:unread), sender (from:user@example.com), " +
    "subject keywords (subject:AI), or any Gmail search query. Returns subject, sender, labels, category, text body, and newsletterUrl for each newsletter.",
  {
    query: z
      .string()
      .optional()
      .describe(
        "Additional Gmail search query to filter newsletters. Examples: 'is:unread', 'after:2024/04/01', 'from:newsletter@company.com', 'subject:AI weekly'. The Newsletter label filter is always applied automatically."
      ),
    maxResults: z
      .number()
      .min(1)
      .max(100)
      .optional()
      .describe("Max number of newsletters to return (1-100, default 20)"),
    pageToken: z
      .string()
      .optional()
      .describe("Pagination token from a previous list call"),
  },
  async (params) => {
    try {
      const result = await listNewsletters(authClient, {
        query: params.query,
        maxResults: params.maxResults,
        pageToken: params.pageToken,
      });
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(result, null, 2),
          },
        ],
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unknown error";
      return {
        content: [{ type: "text" as const, text: `Error: ${message}` }],
        isError: true,
      };
    }
  }
);

// --- Start the server ---
async function main() {
  // Authorize FIRST — this opens the browser for OAuth on first run
  console.error("Authorizing with Gmail...");
  authClient = await authorize();
  console.error("Gmail authorization successful.");

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Gmail MCP server running on stdio");
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
