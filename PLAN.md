# Gmail Reader MCP Server — Implementation Plan

## TL;DR

Build a TypeScript MCP server (stdio transport) that connects to the Gmail API via Google OAuth 2.0, enabling an LLM to list, search, and read emails from a Google Workspace account — exposing **subject, sender, labels, and full email content**. Includes a dedicated newsletter tool for reading emails labeled "Newsletter". Read-only access only. OAuth refresh tokens persisted to disk for seamless restarts.

> **Phase 1** (complete): Email metadata only (subject, sender, labels/category).
> **Phase 2** (complete): Full email content reading + dedicated newsletter tool.

---

## Architecture Overview

- **Runtime**: Node.js + TypeScript
- **MCP SDK**: `@modelcontextprotocol/sdk` (latest v1.29+)
- **Gmail client**: `googleapis` npm package (official Google API client)
- **Transport**: stdio (spawned by VS Code Copilot, Claude Desktop, etc.)
- **Auth flow**: Google OAuth 2.0 Desktop/Installed app flow — one-time browser consent, refresh token saved to `~/.gmail-mcp/tokens.json`

---

## Google Cloud Console Setup (Prerequisites)

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Create a new project (or use existing)
3. Enable the **Gmail API** (`gmail.googleapis.com`)
4. Configure **OAuth consent screen**:
   - User type: **Internal** (for Workspace org — no verification needed)
   - App name, support email, scopes (add below)
5. Create **OAuth 2.0 Client ID**:
   - Application type: **Desktop app**
   - Download the JSON credentials file → save as `credentials.json` in project root

### Required OAuth Scopes

| Scope | Purpose |
|-------|---------|
| `https://www.googleapis.com/auth/gmail.readonly` | Read all email messages, labels, threads, and profile |

> Only `gmail.readonly` is strictly needed — it covers messages, threads, labels, and profile. No additional scopes required.

---

## Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `GMAIL_CREDENTIALS_PATH` | No | `./credentials.json` | Path to the OAuth `credentials.json` downloaded from Google Cloud Console |
| `GMAIL_TOKEN_PATH` | No | `~/.gmail-mcp/tokens.json` | Path to persist OAuth refresh/access tokens across restarts |
| `GMAIL_MAX_RESULTS` | No | `20` | Default max results for list/search operations (max 100) |

> The `credentials.json` file contains `client_id`, `client_secret`, and `redirect_uris`. These are NOT separate env vars — they come from the downloaded Google Cloud credential file.

---

## MCP Tools

### Phase 1 Tools (Metadata Only)

> Returns **subject**, **sender (from)**, **date**, **labels/category** for each email.

### 1. `gmail_get_profile`

- **Description**: Get the authenticated user's Gmail profile
- **Input**: none
- **Output**: `{ emailAddress, messagesTotal, threadsTotal, historyId }`

### 2. `gmail_list_labels`

- **Description**: List all labels in the Gmail account (system + user-created)
- **Input**: none
- **Output**: Array of `{ id, name, type, messagesTotal, messagesUnread }`

### 3. `gmail_list_emails`

- **Description**: List emails with optional filtering by Gmail query and/or label. Returns metadata only (subject, sender, labels).
- **Input**:
  - `query` (optional string) — Gmail search query (same syntax as Gmail search bar, e.g. `from:boss@company.com`, `subject:invoice`, `after:2024/01/01`, `is:unread`, `label:INBOX`)
  - `labelIds` (optional string[]) — Filter by label IDs (e.g. `["INBOX"]`, `["SENT"]`)
  - `maxResults` (optional number) — Number of results, default 20, max 100
  - `pageToken` (optional string) — Pagination token for next page
- **Output**: Array of `{ id, threadId, subject, from, date, labelIds, category }` + `nextPageToken`

### 4. `gmail_search_emails`

- **Description**: Search emails using Gmail query syntax — convenience wrapper around `gmail_list_emails`
- **Input**:
  - `query` (required string) — Gmail search query string
  - `maxResults` (optional number) — default 20
- **Output**: Same as `gmail_list_emails`

### Phase 2 Tools (Full Content)

> Returns full email metadata **plus text body and HTML body**.

### 5. `gmail_get_email`

- **Description**: Get the full content of a specific email by message ID
- **Input**:
  - `messageId` (required string) — The email message ID
- **Output**: `{ id, threadId, subject, from, date, labelIds, category, body, bodyHtml, snippet }`
- **Note**: Body text is truncated at 50K characters to protect LLM context size

### 6. `gmail_list_newsletters`

- **Description**: List emails with the "Newsletter" label, with full content. Supports filtering by date, unread status, sender, subject keywords, or any Gmail query.
- **Input**:
  - `query` (optional string) — Additional Gmail query to filter newsletters (e.g. `is:unread`, `after:2024/04/01`, `from:newsletter@company.com`, `subject:AI`). The Newsletter label filter is always applied automatically.
  - `maxResults` (optional number) — default 20, max 100
  - `pageToken` (optional string) — Pagination token
- **Output**: Array of `{ id, threadId, subject, from, date, labelIds, category, body, bodyHtml, snippet }` + `nextPageToken`
- **Note**: Body text is truncated at 50K characters per email

### Deferred to Future Phase

- `gmail_get_thread` — Get all messages in a thread with full content

---

## Project Structure

```
get-newsletters-email-mcp/
├── package.json
├── tsconfig.json
├── .env.example
├── .gitignore
├── credentials.json          ← downloaded from Google Cloud (git-ignored)
├── PLAN.md                   ← this file
├── README.md
└── src/
    ├── index.ts              ← MCP server: tool registration, stdio transport
    ├── auth.ts               ← Google OAuth 2.0: credentials, browser consent, token persistence
    ├── gmail.ts              ← Gmail API wrapper: list/get messages, labels, newsletters, profile
    └── types.ts              ← Shared TypeScript interfaces
```

---

## Implementation Phases

### Phase 1: Project Scaffolding

1. Initialize npm project with `package.json` (type: module, bin entry for MCP)
2. Create `tsconfig.json` (target ES2022, module NodeNext, strict mode)
3. Create `.gitignore` (node_modules, dist, credentials.json, tokens.json)
4. Create `.env.example` documenting all environment variables
5. Install dependencies:
   - `@modelcontextprotocol/sdk` — MCP server framework
   - `zod` — schema validation (peer dep of MCP SDK)
   - `googleapis` — official Google API client for Gmail
   - `open` — open browser for OAuth consent flow

### Phase 2: OAuth Authentication *(depends on Phase 1)*

6. Implement `src/auth.ts`:
   - `loadCredentials()` — read `credentials.json` from disk
   - `authorize()` — check for existing refresh token at `GMAIL_TOKEN_PATH`; if missing, launch browser OAuth consent flow on `http://localhost:3000/oauth2callback`, exchange auth code for tokens, save to disk
   - `getAuthenticatedClient()` — return an authenticated `google.auth.OAuth2` client
   - Use Node.js `http` module to create a tiny temp local server to catch the OAuth redirect callback
7. Token refresh handled automatically by `googleapis` library

### Phase 3: Gmail API Wrapper *(depends on Phase 2)*

8. Implement `src/gmail.ts`:
   - `getProfile(auth)` — call `gmail.users.getProfile`
   - `listLabels(auth)` — call `gmail.users.labels.list`
   - `listMessages(auth, { query, labelIds, maxResults, pageToken })` — call `gmail.users.messages.list` then batch-fetch metadata for each message via `gmail.users.messages.get` with `format: 'metadata'`, `metadataHeaders: ['Subject', 'From', 'Date']`
   - Helper: `parseHeaders(headers)` — extract Subject, From, Date from message headers
   - Helper: `categorizeEmail(labelIds)` — map Gmail label IDs to a human-readable category (Primary, Social, Promotions, Updates, Forums, etc.)
   - `getMessage(auth, messageId)` — call `gmail.users.messages.get` with `format: 'full'`, parse MIME parts to extract text/plain and text/html body
   - `listNewsletters(auth, { query, maxResults, pageToken })` — list emails with `label:Newsletter`, fetch full content for each
   - Helper: `extractBody(payload)` — recursively walk MIME parts, decode base64url body content
   - Helper: `decodeBase64Url(data)` — decode Gmail's base64url-encoded body data

### Phase 4: MCP Server Integration *(depends on Phase 3)*

9. Implement `src/index.ts`:
   - Import `McpServer` from `@modelcontextprotocol/sdk/server/mcp.js`
   - Import `StdioServerTransport` from `@modelcontextprotocol/sdk/server/stdio.js`
   - On startup: call `authorize()` to get authenticated Gmail client
   - Register 6 tools using `server.tool()` with Zod input schemas
   - Connect to stdio transport
10. Implement `src/types.ts` — shared interfaces for email metadata, full email content, newsletter results, and label info

### Phase 5: Build & Configuration *(depends on Phase 4)*

11. Add build script (`tsc`) and start script (`node dist/index.js`) to `package.json`
12. Create `README.md` with full setup instructions (Google Cloud setup, credentials, running)
13. Add example MCP server config for:
    - VS Code (`.vscode/mcp.json`)
    - Claude Desktop (`claude_desktop_config.json`)

---

## Verification Checklist

- [ ] `npm run build` compiles without errors
- [ ] First run opens browser for OAuth consent, token is saved to disk
- [ ] Subsequent runs skip OAuth (token reused)
- [ ] MCP Inspector test: `npx @modelcontextprotocol/inspector node dist/index.js`
- [ ] `gmail_get_profile` → returns email address
- [ ] `gmail_list_labels` → returns INBOX, SENT, DRAFT, etc.
- [ ] `gmail_list_emails` with `query: "is:unread"` → returns unread emails with subject, sender, labels
- [ ] `gmail_search_emails` with `query: "from:someone@example.com"` → returns matching emails with subject, sender, labels
- [ ] Each email result includes `subject`, `from`, `labelIds`, and `category` fields
- [ ] `gmail_get_email` with a valid message ID → returns full email body text + HTML
- [ ] `gmail_list_newsletters` → returns newsletters with full content
- [ ] `gmail_list_newsletters` with `query: "is:unread"` → returns only unread newsletters
- [ ] `gmail_list_newsletters` with `query: "after:2024/04/01"` → returns newsletters after date
- [ ] Newsletter body text is truncated at 50K characters
- [ ] VS Code: Add to MCP config → tools appear and are callable

---

## Key Decisions

| Decision | Rationale |
|----------|-----------|
| TypeScript over JavaScript | Type safety, better DX, catches errors at compile time |
| stdio transport | Simplest for local desktop use; no HTTP server to manage |
| `googleapis` npm package | Official Google client; handles token refresh, retries, pagination |
| Desktop app OAuth flow | Appropriate for locally-running MCP server; one-time browser consent |
| Read-only scope only | `gmail.readonly` is sufficient; no write/send/delete capabilities |
| Token file persistence | Avoids re-authorization on every server restart |
| No email sending/modifying | Out of scope — this is a read-only email reader |
| Metadata only (Phase 1) | Subject, sender, labels only — no email body content to keep LLM context lean |
| Full content (Phase 2) | Body text + HTML for `gmail_get_email` and `gmail_list_newsletters`, truncated at 50K chars |
| Newsletter-specific tool | Dedicated tool with `label:Newsletter` auto-filter for focused newsletter reading |
| Email content deferred | Thread-level content (`gmail_get_thread`) will be planned separately |

---

## Rate Limits & Constraints

| Constraint | Details |
|------------|---------|
| Gmail API quota | 250 quota units/second per user |
| `messages.list` cost | 5 units per call |
| `messages.get` cost | 5 units per call |
| Batch metadata fetch (20 msgs) | ~105 units — well within limits |
| `maxResults` cap | 100 per request (hard limit to avoid quota issues) |

---

## Further Considerations

1. **Body truncation**: Email bodies are truncated at 50K characters to protect LLM context windows. Text/plain is preferred over text/html when both are available.
2. **Thread-level reading (Future Phase)**: `gmail_get_thread` will retrieve all messages in a thread. Needs careful design for long threads.
3. **Attachments**: Not in scope. Will be considered alongside thread reading.
4. **Pagination**: All list operations support `pageToken` for paginated results, enabling traversal of large mailboxes.
5. **Error handling**: Gmail API errors (auth failures, quota exceeded, not found) will be returned as MCP tool errors with descriptive messages.
6. **Category detection**: Gmail uses special label IDs for categories (`CATEGORY_PERSONAL`, `CATEGORY_SOCIAL`, `CATEGORY_PROMOTIONS`, `CATEGORY_UPDATES`, `CATEGORY_FORUMS`). These will be mapped to human-readable category names in the output.
7. **Newsletter label**: The `gmail_list_newsletters` tool relies on a user-created label named "Newsletter" in Gmail. Users must apply this label to their newsletter emails (manually or via Gmail filter rules).
