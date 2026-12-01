#!/usr/bin/env node
// haya MCP server: drives a Haya monorepo checkout (such as ~/code/haya-poc).
// The checkout is found from the session's working directory on every call,
// so the same server works for any clone or worktree. Dependency-free; speaks
// MCP (JSON-RPC 2.0, newline-delimited) over stdio. For the old stack in
// ~/code/haysto-v2, see haysto-v2.mjs.

import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const MAX_OUTPUT = 8000;
const CHECK_TIMEOUT = 300_000;
const LONG_TIMEOUT = 900_000;
const APP_DOMAIN = "haya-local.dev";

const SCOPE_NOTE =
  " Acts on the Haya monorepo checkout that contains the session's working directory (found by infra/compose.yml, .moon/workspace.yml and Makefile); for the old ~/code/haysto-v2 stack use the haysto-v2 server's tools instead.";

// The files that mark the root of a Haya monorepo checkout.
const ROOT_MARKERS = ["infra/compose.yml", ".moon/workspace.yml", "Makefile"];

const SERVICES = [
  "api",
  "create",
  "collect",
  "collaborate",
  "supervisor",
  "nginx",
  "mysql",
  "redis",
  "mail",
  "seaweedfs",
];

const WAIT_DEFAULT = ["api", "create", "collect", "collaborate", "nginx"];

// What each app should answer once it's ready, through nginx.
const HTTP_PROBES = {
  api: { url: `https://api.${APP_DOMAIN}/sanctum/csrf-cookie`, ok: ["204"] },
  create: { url: `https://admin.${APP_DOMAIN}/auth/login`, ok: ["200"] },
  collect: { url: `https://dashboard.${APP_DOMAIN}/auth/login`, ok: ["200"] },
  collaborate: { url: `https://partner.${APP_DOMAIN}/auth/login`, ok: ["200"] },
};

// ---------------------------------------------------------------------------
// Finding the checkout
// ---------------------------------------------------------------------------

class NotInRepoError extends Error {}

function isRoot(dir) {
  return ROOT_MARKERS.every((marker) => existsSync(join(dir, marker)));
}

function findRoot() {
  const starts = [process.env.CLAUDE_PROJECT_DIR, process.env.PWD, process.cwd()].filter(Boolean);

  for (const start of starts) {
    let dir = resolve(start);

    for (;;) {
      if (isRoot(dir)) return dir;
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }

  throw new NotInRepoError(
    `Not inside a Haya monorepo checkout (looked up from: ${[...new Set(starts)].join(", ")}). ` +
      "Start Claude Code in the monorepo, or use the haysto-v2 server for the old stack.",
  );
}

// The compose project name, from the top-level `name:` in infra/compose.yml.
function projectName(root) {
  const match = readFileSync(join(root, "infra/compose.yml"), "utf8").match(/^name:\s*(\S+)/m);
  return match ? match[1] : "haya";
}

// ---------------------------------------------------------------------------
// Running commands
// ---------------------------------------------------------------------------

// The workspace image's user matches the host user (see infra/compose.yml).
const commandEnv = {
  ...process.env,
  HOST_UID: process.env.HOST_UID ?? String(process.getuid()),
  HOST_GID: process.env.HOST_GID ?? String(process.getgid()),
};

function tail(text) {
  if (text.length <= MAX_OUTPUT) return text;
  return `... (truncated, showing last ${MAX_OUTPUT} chars)\n` + text.slice(-MAX_OUTPUT);
}

async function run(root, cmd, args, opts) {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      cwd: root,
      env: commandEnv,
      timeout: opts?.timeout ?? CHECK_TIMEOUT,
      maxBuffer: 32 * 1024 * 1024,
      signal: opts?.signal,
    });
    const out = [stdout, stderr].filter(Boolean).join("\n").trim();
    return out ? tail(out) : "(no output)";
  } catch (err) {
    const out = [err?.stdout, err?.stderr].filter(Boolean).join("\n").trim();
    return `Command failed: ${cmd} ${args.join(" ")}\n${tail(out || err?.message || "unknown error")}`;
  }
}

const composeArgsCache = new Map();

// The compose arguments the Makefile uses (`make dc`), which include any
// profiles enabled in .env. Falls back to the plain command if make fails,
// for example when .env is missing.
async function composeArgs(root) {
  if (!composeArgsCache.has(root)) {
    let parts;

    try {
      const { stdout } = await execFileAsync("make", ["-s", "dc"], {
        cwd: root,
        env: commandEnv,
        timeout: 30_000,
      });
      parts = stdout.trim().split(/\s+/).filter(Boolean);
      if (parts[0] === "docker") parts.shift();
    } catch {
      parts = [];
    }

    if (parts[0] !== "compose") {
      parts = ["compose", "--project-directory", ".", "-f", "infra/compose.yml"];
    }

    composeArgsCache.set(root, parts);
  }

  return composeArgsCache.get(root);
}

async function compose(root, args, opts) {
  return run(root, "docker", [...(await composeArgs(root)), ...args], opts);
}

async function composeJson(root, args) {
  try {
    const { stdout } = await execFileAsync("docker", [...(await composeArgs(root)), ...args], {
      cwd: root,
      env: commandEnv,
      timeout: 30_000,
    });
    return parseJsonLines(stdout);
  } catch {
    return [];
  }
}

function parseJsonLines(text) {
  const trimmed = text.trim();
  if (!trimmed) return [];

  try {
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return trimmed
      .split("\n")
      .filter(Boolean)
      .flatMap((line) => {
        try {
          return [JSON.parse(line)];
        } catch {
          return [];
        }
      });
  }
}

// ---------------------------------------------------------------------------
// Other stacks
// ---------------------------------------------------------------------------

async function runningProjects() {
  try {
    const { stdout } = await execFileAsync("docker", ["compose", "ls", "--format", "json"], {
      timeout: 30_000,
    });
    return parseJsonLines(stdout).filter((project) => /running/i.test(project.Status ?? ""));
  } catch {
    return [];
  }
}

// Running stacks that would clash with this checkout's: the old haysto-v2
// stack (same hostnames and ports), or another checkout using the same
// compose project name (it would take over that checkout's containers).
async function conflicts(root) {
  const ownName = projectName(root);
  const ownFile = join(root, "infra/compose.yml");

  return (await runningProjects())
    .filter((project) => {
      const files = String(project.ConfigFiles ?? "");
      if (project.Name === ownName) return !files.split(",").includes(ownFile);
      return project.Name === "haysto-v2" || /haysto-v2/.test(files);
    })
    .map((project) => `${project.Name} (${project.Status}, ${project.ConfigFiles})`);
}

async function refuseIfConflicting(root) {
  const found = await conflicts(root);
  if (!found.length) return null;

  return (
    `Not started: another stack is using the same hostnames, ports or project name:\n${found.join("\n")}\n` +
    "Stop it first (old stack: the haysto-v2 server's haysto_down; another checkout: `make down` there), then retry."
  );
}

// ---------------------------------------------------------------------------
// Readiness
// ---------------------------------------------------------------------------

async function httpStatus(url) {
  try {
    const { stdout } = await execFileAsync(
      "curl",
      ["-sk", "-o", "/dev/null", "-w", "%{http_code}", "--max-time", "10", url],
      { timeout: 15_000 },
    );
    return stdout.trim();
  } catch {
    return "000";
  }
}

async function probe(root, service) {
  const containers = await composeJson(root, ["ps", "--format", "json"]);
  const state = containers.find((c) => c.Service === service)?.State ?? "missing";

  if (!/^running$/i.test(state.trim())) return { service, ready: false, detail: state };

  const check = HTTP_PROBES[service];
  if (!check) return { service, ready: true, detail: state };

  const status = await httpStatus(check.url);
  return check.ok.includes(status)
    ? { service, ready: true, detail: `serving (${check.url} → ${status})` }
    : { service, ready: false, detail: `running, ${check.url} → ${status}` };
}

async function waitHealthy(root, services, timeoutMs, signal) {
  const deadline = Date.now() + timeoutMs;
  const format = (rows) => rows.map((r) => `${r.service}: ${r.detail}`).join("\n");
  let last = [];

  for (;;) {
    if (signal?.aborted) return `Wait aborted.\n${format(last)}`;

    last = [];
    for (const service of services) last.push(await probe(root, service));

    if (last.every((r) => r.ready)) return `All services ready:\n${format(last)}`;

    if (Date.now() >= deadline) {
      return (
        `Timed out after ${timeoutMs}ms. Not ready:\n${format(last.filter((r) => !r.ready))}\n` +
        `Ready:\n${format(last.filter((r) => r.ready)) || "(none)"}`
      );
    }

    await new Promise((r) => setTimeout(r, 5000));
  }
}

// ---------------------------------------------------------------------------
// Tool definitions
// ---------------------------------------------------------------------------

const enumProp = (values, description, def) => ({
  type: "string",
  enum: values,
  description,
  ...(def !== undefined ? { default: def } : {}),
});
const boolProp = (description, def) => ({ type: "boolean", description, default: def });

const MOON_TARGET = /^[A-Za-z0-9_-]*:[A-Za-z0-9_-]+$/;

const tools = [
  {
    name: "haya_status",
    description:
      "Show the checkout this server is using, its container status, and any other running stack that would clash (the old haysto-v2 stack, or another checkout with the same project name). Read-only. Call this first.",
    properties: {},
    async execute(root) {
      const containers = await composeJson(root, ["ps", "--all", "--format", "json"]);
      const lines = [`Checkout: ${root} (compose project ${projectName(root)})`];

      if (containers.length) {
        lines.push(
          ...containers.map((c) => {
            const ports = Array.isArray(c.Publishers)
              ? [
                  ...new Set(
                    c.Publishers.filter((p) => p?.PublishedPort && String(p.PublishedPort) !== "0").map(
                      (p) => `${p.PublishedPort}->${p.TargetPort}`,
                    ),
                  ),
                ].join(", ")
              : "";
            return `${c.Service ?? c.Name}: ${c.State ?? c.Status}${ports ? ` (${ports})` : ""}`;
          }),
        );

        const running = new Set(containers.filter((c) => c.State === "running").map((c) => c.Service));
        const missing = SERVICES.filter((s) => !running.has(s));
        if (missing.length) lines.push(`Not running: ${missing.join(", ")} (start with haya_up)`);
      } else {
        lines.push("No containers for this checkout (start with haya_up).");
      }

      const clashes = await conflicts(root);
      if (clashes.length) lines.push(`Clashing stacks running:\n${clashes.join("\n")}`);

      return lines.join("\n");
    },
  },
  {
    name: "haya_up",
    description:
      "Start the stack (`make up`, which runs pnpm install through the install service first). Refuses if the old haysto-v2 stack or another checkout's stack is running. Waits until the apps answer over HTTPS unless wait=false.",
    properties: { wait: boolProp("Wait until the apps are ready before returning", true) },
    async execute(root, args, signal) {
      const refused = await refuseIfConflicting(root);
      if (refused) return refused;

      const parts = [await run(root, "make", ["up"], { timeout: LONG_TIMEOUT })];
      if (args.wait) parts.push(await waitHealthy(root, WAIT_DEFAULT, 300_000, signal));
      return parts.join("\n---\n");
    },
  },
  {
    name: "haya_down",
    description: "Stop the stack (`make down`).",
    properties: {},
    execute: (root) => run(root, "make", ["down"], { timeout: CHECK_TIMEOUT }),
  },
  {
    name: "haya_restart",
    description:
      "Restart the stack (`make restart`: down, then up). Waits until the apps answer over HTTPS unless wait=false.",
    properties: { wait: boolProp("Wait until the apps are ready before returning", true) },
    async execute(root, args, signal) {
      const refused = await refuseIfConflicting(root);
      if (refused) return refused;

      const parts = [await run(root, "make", ["restart"], { timeout: LONG_TIMEOUT })];
      if (args.wait) parts.push(await waitHealthy(root, WAIT_DEFAULT, 300_000, signal));
      return parts.join("\n---\n");
    },
  },
  {
    name: "haya_wait_healthy",
    description:
      "Wait until services are running and the apps answer through nginx (admin, dashboard and partner /auth/login return 200; the API's /sanctum/csrf-cookie returns 204). Polls every 5s until the timeout.",
    properties: {
      services: {
        type: "array",
        items: { type: "string", enum: SERVICES },
        description: "Which services to wait for",
        default: WAIT_DEFAULT,
      },
      timeoutMs: { type: "number", description: "Max wait in ms (default 300000)", default: 300_000 },
    },
    execute: (root, args, signal) =>
      waitHealthy(root, args.services ?? WAIT_DEFAULT, args.timeoutMs ?? 300_000, signal),
  },
  {
    name: "haya_build",
    description:
      "Build Docker images: all (`make build`), workspace (the Nuxt apps, install and Moon) or api (the API and supervisor).",
    properties: { image: enumProp(["all", "workspace", "api"], "Which image to build", "all") },
    execute(root, args) {
      if (args.image === "all") return run(root, "make", ["build"], { timeout: LONG_TIMEOUT });
      return compose(root, ["build", args.image], { timeout: LONG_TIMEOUT });
    },
  },
  {
    name: "haya_logs",
    description:
      "Read recent logs for a service. Read-only. Use tail to limit lines and contains to filter (e.g. 'ERROR'). The Nuxt apps are SPAs, so runtime errors are in the browser console, not these logs.",
    properties: {
      service: enumProp(SERVICES, "Which service's logs to read"),
      tail: { type: "number", description: "Number of recent lines (default 100, max 2000)", default: 100 },
      contains: { type: "string", description: "Only show lines containing this substring" },
    },
    required: ["service"],
    async execute(root, args) {
      const lines = Math.max(1, Math.min(args.tail ?? 100, 2000));
      const out = await compose(root, ["logs", "--no-color", "--tail", String(lines), args.service], {
        timeout: 60_000,
      });
      const clean = out.replace(/\u001b\[[0-9;]*m/g, "");
      if (!args.contains) return clean;
      const needle = args.contains.toLowerCase();
      const hits = clean.split("\n").filter((line) => line.toLowerCase().includes(needle));
      return hits.length ? tail(hits.join("\n")) : "(no matching lines)";
    },
  },
  {
    name: "haya_exec_api",
    description:
      "Run a non-interactive shell command in the api container (e.g. 'php artisan about', or tinker with --execute). Requires the stack to be up. Local only; never for interactive shells.",
    properties: {
      command: { type: "string", description: "Shell command to run in the api container" },
      timeoutMs: { type: "number", description: "Timeout in ms (default 120000)" },
    },
    required: ["command"],
    execute: (root, args) =>
      compose(root, ["exec", "-T", "api", "sh", "-c", args.command], {
        timeout: args.timeoutMs ?? 120_000,
      }),
  },
  {
    name: "haya_migrate",
    description: "Run database migrations (`make migrate`). Requires the stack to be up.",
    properties: {},
    execute: (root) => run(root, "make", ["migrate"], { timeout: CHECK_TIMEOUT }),
  },
  {
    name: "haya_seed",
    description:
      "Run a non-destructive seeder: cases (bulk dev cases), case (one dev case), deployment-safe, fact-find, or permissions (reseed permissions). Requires the stack to be up. A full drop and re-seed (`make fresh`) isn't offered here; ask the user to run it.",
    properties: {
      target: enumProp(["cases", "case", "deployment-safe", "fact-find", "permissions"], "Which seeder to run"),
    },
    required: ["target"],
    execute(root, args) {
      const targets = {
        cases: "cases",
        case: "case",
        "deployment-safe": "seed_deployment_safe",
        "fact-find": "seed_fact_find",
        permissions: "update_permissions",
      };
      return run(root, "make", [targets[args.target]], { timeout: LONG_TIMEOUT });
    },
  },
  {
    name: "haya_install",
    description:
      "Install JS dependencies (`make install`: pnpm install in the install container). Can update pnpm-lock.yaml; ask the user before running it for a dependency change.",
    properties: {},
    execute: (root) => run(root, "make", ["install"], { timeout: LONG_TIMEOUT }),
  },
  {
    name: "haya_check",
    description:
      "Run lint, format and analyse on the projects affected by uncommitted changes (`make check`, i.e. `moon run :check --affected`). The usual check before handing work back.",
    properties: {},
    execute: (root) => run(root, "make", ["check"], { timeout: LONG_TIMEOUT }),
  },
  {
    name: "haya_moon",
    description:
      "Run Moon tasks in the workspace container, e.g. targets ['create:lint'], [':check'] with affected=true, ['api:analyse'], ['create:analyse-baseline'], or ['inventory-check:inventory'] with args ['--complete']. Task names are in .moon/tasks/*.yml and each project's moon.yml.",
    properties: {
      targets: {
        type: "array",
        items: { type: "string" },
        description: "Moon targets, as project:task or :task (all projects)",
      },
      affected: boolProp("Only run for projects affected by uncommitted changes (--affected)", false),
      args: {
        type: "array",
        items: { type: "string" },
        description: "Arguments passed to the task itself (after --)",
      },
    },
    required: ["targets"],
    execute(root, args) {
      const targets = args.targets ?? [];
      const invalid = targets.filter((t) => !MOON_TARGET.test(t));
      if (!targets.length || invalid.length) {
        return `Invalid targets: ${invalid.join(", ") || "(none given)"}. Use project:task or :task.`;
      }

      const moonArgs = ["run", ...targets, ...(args.affected ? ["--affected"] : [])];
      if (args.args?.length) moonArgs.push("--", ...args.args);

      return compose(root, ["run", "--rm", "-T", "workspace", "moon", ...moonArgs], {
        timeout: LONG_TIMEOUT,
      });
    },
  },
];

const toolsByName = new Map(tools.map((t) => [t.name, t]));

function withDefaults(tool, args) {
  const out = { ...(args ?? {}) };
  for (const [key, schema] of Object.entries(tool.properties)) {
    if (out[key] === undefined && schema.default !== undefined) out[key] = schema.default;
  }
  return out;
}

// ---------------------------------------------------------------------------
// MCP stdio transport
// ---------------------------------------------------------------------------

const inflight = new Map();

function send(msg) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
}

async function handle(msg) {
  const { id, method, params } = msg;

  switch (method) {
    case "initialize":
      return send({
        id,
        result: {
          protocolVersion: params?.protocolVersion ?? "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "haya", version: "1.1.0" },
        },
      });
    case "ping":
      return send({ id, result: {} });
    case "tools/list":
      return send({
        id,
        result: {
          tools: tools.map((t) => ({
            name: t.name,
            description: t.description + SCOPE_NOTE,
            inputSchema: {
              type: "object",
              properties: t.properties,
              ...(t.required ? { required: t.required } : {}),
            },
          })),
        },
      });
    case "tools/call": {
      const tool = toolsByName.get(params?.name);
      if (!tool) {
        return send({ id, error: { code: -32602, message: `Unknown tool: ${params?.name}` } });
      }

      const controller = new AbortController();
      inflight.set(id, controller);

      try {
        const root = findRoot();
        const text = await tool.execute(root, withDefaults(tool, params.arguments), controller.signal);
        send({ id, result: { content: [{ type: "text", text }] } });
      } catch (err) {
        send({
          id,
          result: { content: [{ type: "text", text: String(err?.message ?? err) }], isError: true },
        });
      } finally {
        inflight.delete(id);
      }
      return;
    }
    case "notifications/cancelled":
      inflight.get(params?.requestId)?.abort();
      return;
    default:
      if (id !== undefined) {
        send({ id, error: { code: -32601, message: `Method not found: ${method}` } });
      }
  }
}

createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return send({ id: null, error: { code: -32700, message: "Parse error" } });
  }
  handle(msg);
});
