import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import {
  buildActionUrl,
  buildAppManifest,
  convertPemToPkcs8,
  formatNextSteps,
  parseConversionResponse,
  parseSetupArgs,
  renderFormHtml,
  SETUP_USAGE,
  validateCallbackQuery,
} from "./github-app/manifest";

const GITHUB_API_VERSION = "2026-03-10";
const REQUEST_TIMEOUT_MS = 15000;

function openBrowser(url: string): void {
  const command =
    process.platform === "darwin"
      ? { bin: "open", args: [url] }
      : process.platform === "win32"
        ? { bin: "cmd", args: ["/c", "start", "", url] }
        : { bin: "xdg-open", args: [url] };

  try {
    const child = spawn(command.bin, command.args, {
      detached: true,
      stdio: "ignore",
    });
    child.on("error", () => {
      // Ignore launcher errors. The terminal prints the URL below.
    });
    child.unref();
  } catch {
    // Ignore launcher errors. The terminal prints the URL below.
  }
}

function sendHtml(res: http.ServerResponse, status: number, html: string): void {
  res.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(html);
}

async function exchangeManifestCode(code: string): Promise<unknown> {
  const response = await fetch(
    `https://api.github.com/app-manifests/${encodeURIComponent(code)}/conversions`,
    {
      method: "POST",
      headers: {
        accept: "application/vnd.github+json",
        "x-github-api-version": GITHUB_API_VERSION,
        "user-agent": "feedback-duck",
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    },
  );
  if (!response.ok) {
    throw new Error(`GitHub manifest conversion failed with HTTP ${response.status}.`);
  }
  return response.json();
}

async function main(): Promise<void> {
  const parsed = parseSetupArgs(process.argv.slice(2));
  if (parsed.kind === "help") {
    console.log(SETUP_USAGE);
    return;
  }
  if (parsed.kind === "error") {
    console.error(`Error: ${parsed.message}\n`);
    console.error(SETUP_USAGE);
    process.exitCode = 1;
    return;
  }

  const { options } = parsed;
  const state = randomBytes(24).toString("hex");
  const outPath = path.resolve(process.cwd(), options.out);
  let settled = false;

  const server = http.createServer(async (req, res) => {
    const hostHeader = req.headers.host ?? "127.0.0.1";
    const url = new URL(req.url ?? "/", `http://${hostHeader}`);

    if (req.method === "GET" && url.pathname === "/") {
      const address = server.address();
      if (address === null || typeof address === "string") {
        sendHtml(res, 500, "<p>Server address unavailable.</p>");
        return;
      }
      const redirectUrl = `http://127.0.0.1:${address.port}/callback`;
      const actionUrl = buildActionUrl(options.org, state);
      const manifest = buildAppManifest({ name: options.name, redirectUrl });
      sendHtml(res, 200, renderFormHtml(actionUrl, manifest));
      return;
    }

    if (req.method === "GET" && url.pathname === "/callback") {
      if (settled) {
        sendHtml(res, 409, "<p>Setup already completed.</p>");
        return;
      }

      const check = validateCallbackQuery(url.searchParams, state);
      if (!check.ok) {
        sendHtml(res, 400, `<p>${check.error}</p>`);
        return;
      }

      settled = true;
      try {
        const raw = await exchangeManifestCode(check.code);
        const conversion = parseConversionResponse(raw);
        if (!conversion.ok) {
          throw new Error(conversion.error);
        }

        const pkcs8Pem = convertPemToPkcs8(conversion.pem);
        writeFileSync(outPath, pkcs8Pem, { encoding: "utf8", mode: 0o600 });
        chmodSync(outPath, 0o600);

        sendHtml(
          res,
          200,
          [
            "<!doctype html>",
            '<html lang="en">',
            '<head><meta charset="utf-8"><title>Feedback Duck Setup Complete</title></head>',
            "<body>",
            "<h1>GitHub App created</h1>",
            `<p>App ID: <code>${conversion.id}</code></p>`,
            "<p>Return to your terminal for the next commands. You can close this tab.</p>",
            "</body>",
            "</html>",
          ].join("\n"),
        );

        const nextSteps = formatNextSteps(
          conversion.htmlUrl === undefined
            ? { appId: conversion.id, keyPath: options.out }
            : { appId: conversion.id, keyPath: options.out, htmlUrl: conversion.htmlUrl },
        );
        console.log(nextSteps);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Setup failed.";
        sendHtml(res, 500, "<p>GitHub App setup failed. Check your terminal.</p>");
        console.error(`Error: ${message}`);
        process.exitCode = 1;
      } finally {
        server.close();
      }
      return;
    }

    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Not found");
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve();
    });
  });

  const address = server.address();
  if (address === null || typeof address === "string") {
    server.close();
    throw new Error("Could not bind local callback server.");
  }

  const localUrl = `http://127.0.0.1:${address.port}/`;
  console.log(`Open this URL in your browser to create the GitHub App:\n  ${localUrl}`);
  openBrowser(localUrl);
}

await main();
