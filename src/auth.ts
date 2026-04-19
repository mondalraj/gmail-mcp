import { google } from "googleapis";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { OAuth2Client } from "google-auth-library";
import open from "open";

const SCOPES = ["https://www.googleapis.com/auth/gmail.readonly"];
const REDIRECT_PORT = 3000;
const REDIRECT_URI = `http://localhost:${REDIRECT_PORT}/oauth2callback`;

function getCredentialsPath(): string {
  return process.env.GMAIL_CREDENTIALS_PATH || "./credentials.json";
}

function getTokenPath(): string {
  const tokenPath =
    process.env.GMAIL_TOKEN_PATH || "~/.gmail-mcp/tokens.json";
  return tokenPath.replace(/^~/, process.env.HOME || "");
}

interface InstalledCredentials {
  installed: {
    client_id: string;
    client_secret: string;
    redirect_uris: string[];
  };
}

export function loadCredentials(): InstalledCredentials {
  const credPath = getCredentialsPath();
  if (!fs.existsSync(credPath)) {
    throw new Error(
      `Credentials file not found at ${credPath}. ` +
        `Download it from Google Cloud Console and save it as credentials.json`
    );
  }
  const content = fs.readFileSync(credPath, "utf-8");
  return JSON.parse(content) as InstalledCredentials;
}

function loadSavedToken(): object | null {
  const tokenPath = getTokenPath();
  if (!fs.existsSync(tokenPath)) {
    return null;
  }
  const content = fs.readFileSync(tokenPath, "utf-8");
  return JSON.parse(content) as object;
}

function saveToken(token: object): void {
  const tokenPath = getTokenPath();
  const dir = path.dirname(tokenPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(tokenPath, JSON.stringify(token, null, 2), "utf-8");
}

function authorizeViaLocalServer(
  oAuth2Client: OAuth2Client
): Promise<OAuth2Client> {
  return new Promise((resolve, reject) => {
    const authUrl = oAuth2Client.generateAuthUrl({
      access_type: "offline",
      scope: SCOPES,
      prompt: "consent",
    });

    const server = http.createServer(async (req, res) => {
      if (!req.url?.startsWith("/oauth2callback")) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }

      const url = new URL(req.url, `http://localhost:${REDIRECT_PORT}`);
      const code = url.searchParams.get("code");
      const error = url.searchParams.get("error");

      if (error) {
        res.writeHead(400);
        res.end(`Authorization error: ${error}`);
        server.close();
        reject(new Error(`Authorization denied: ${error}`));
        return;
      }

      if (!code) {
        res.writeHead(400);
        res.end("No authorization code received");
        server.close();
        reject(new Error("No authorization code received"));
        return;
      }

      try {
        const { tokens } = await oAuth2Client.getToken(code);
        oAuth2Client.setCredentials(tokens);
        saveToken(tokens);

        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(
          "<html><body><h1>Authorization successful!</h1>" +
            "<p>You can close this tab and return to the terminal.</p></body></html>"
        );
        server.close();
        resolve(oAuth2Client);
      } catch (err) {
        res.writeHead(500);
        res.end("Failed to exchange authorization code");
        server.close();
        reject(err);
      }
    });

    server.listen(REDIRECT_PORT, () => {
      console.error(
        `Opening browser for Google OAuth consent...\n${authUrl}`
      );
      open(authUrl).catch(() => {
        console.error(
          `Could not open browser automatically. Please visit:\n${authUrl}`
        );
      });
    });

    server.on("error", (err) => {
      reject(
        new Error(
          `Failed to start OAuth callback server on port ${REDIRECT_PORT}: ${err.message}`
        )
      );
    });
  });
}

export async function authorize(): Promise<OAuth2Client> {
  const credentials = loadCredentials();
  const { client_id, client_secret } = credentials.installed;

  const oAuth2Client = new google.auth.OAuth2(
    client_id,
    client_secret,
    REDIRECT_URI
  );

  const savedToken = loadSavedToken();
  if (savedToken) {
    oAuth2Client.setCredentials(savedToken);

    // Listen for token refresh events and persist updated tokens
    oAuth2Client.on("tokens", (tokens) => {
      const currentToken = loadSavedToken() || {};
      const merged = { ...currentToken, ...tokens };
      saveToken(merged);
    });

    return oAuth2Client;
  }

  return authorizeViaLocalServer(oAuth2Client);
}
