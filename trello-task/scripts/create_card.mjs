#!/usr/bin/env node
/**
 * Create a Trello card for the current project.
 *
 * No secrets are hardcoded: credentials come from the environment or local
 * .env files. The project is discovered by matching the current checkout
 * (including worktrees) against agents-runtime project configs.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";

const API = "https://api.trello.com/1";
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_DESCRIPTION = 16_000;

function fail(message) {
  console.error(`ERROR: ${message}`);
  process.exit(1);
}

function usage() {
  console.log(`Usage:
  create_card.mjs --project-root <dir> --list inbox|bugfix --title <text> [options]
  create_card.mjs --project-root <dir> --input <payload.json> [options]

Options:
  --project-root <dir>       Project checkout or worktree (default: cwd)
  --config <path>            Explicit agents-runtime project config
  --list <inbox|bugfix>      Target Trello list
  --title <text>             Card title
  --description <text>       Card description (Markdown)
  --description-file <path>  Read description from a file
  --checklist-file <path>    JSON array or Markdown checklist
  --checklist-item <text>    Add one checklist item (repeatable)
  --attach <path>            Attach a file (repeatable)
  --branch <name>            Override current git branch label
  --pos top|bottom           New card position (default: top)
  --input <path>             JSON payload with list/title/description/checklist/attachments
  --dry-run                  Resolve everything without calling Trello
  --print-project            Print the discovered project and exit
  --force                    Create a card even if the same title exists in the list
  --help                     Show this help
`);
}

function parseArgs(argv) {
  const args = {
    projectRoot: process.cwd(),
    list: undefined,
    title: undefined,
    description: undefined,
    descriptionFile: undefined,
    checklistFile: undefined,
    checklistItems: [],
    attachments: [],
    branch: undefined,
    pos: "top",
    input: undefined,
    config: undefined,
    dryRun: false,
    printProject: false,
    force: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    const take = () => {
      if (value === undefined || value.startsWith("--")) {
        fail(`missing value for ${flag}`);
      }
      index += 1;
      return value;
    };
    switch (flag) {
      case "--project-root":
        args.projectRoot = take();
        break;
      case "--config":
        args.config = take();
        break;
      case "--list":
        args.list = take();
        break;
      case "--title":
        args.title = take();
        break;
      case "--description":
        args.description = take();
        break;
      case "--description-file":
        args.descriptionFile = take();
        break;
      case "--checklist-file":
        args.checklistFile = take();
        break;
      case "--checklist-item":
        args.checklistItems.push(take());
        break;
      case "--attach":
        args.attachments.push(take());
        break;
      case "--branch":
        args.branch = take();
        break;
      case "--pos":
        args.pos = take();
        break;
      case "--input":
        args.input = take();
        break;
      case "--dry-run":
        args.dryRun = true;
        break;
      case "--print-project":
        args.printProject = true;
        break;
      case "--force":
        args.force = true;
        break;
      case "--help":
      case "-h":
        usage();
        process.exit(0);
        break;
      default:
        fail(`unknown argument ${flag}`);
    }
  }
  return args;
}

function parseEnvFile(path) {
  const values = {};
  if (!existsSync(path)) {
    return values;
  }
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!match) {
      continue;
    }
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    values[match[1]] = value;
  }
  return values;
}

function resolveConfigsDir() {
  const candidates = [];
  if (process.env.AGENTS_RUNTIME_CONFIGS_DIR) {
    candidates.push(resolve(process.env.AGENTS_RUNTIME_CONFIGS_DIR));
  }
  const dispatcher = process.env.AGENTS_RUNTIME_DISPATCHER
    ? resolve(process.env.AGENTS_RUNTIME_DISPATCHER)
    : join(homedir(), "projects", "agents-runtime", "configs", "_dispatcher.json");
  if (existsSync(dispatcher)) {
    try {
      const parsed = JSON.parse(readFileSync(dispatcher, "utf8"));
      if (typeof parsed.configs_dir === "string") {
        candidates.push(resolve(dirname(dispatcher), parsed.configs_dir));
      }
    } catch {
      // Fall through to the default below.
    }
  }
  candidates.push(join(homedir(), "projects", "agents-runtime", "configs"));
  return [...new Set(candidates)].filter((dir) => existsSync(dir));
}

function isInside(child, parent) {
  return child === parent || child.startsWith(`${parent}${sep}`);
}

function discoverProject(projectRoot, explicitConfig) {
  if (explicitConfig) {
    const path = resolve(explicitConfig);
    if (!existsSync(path)) {
      fail(`config does not exist: ${path}`);
    }
    return { config: JSON.parse(readFileSync(path, "utf8")), path };
  }

  const root = resolve(projectRoot);
  const dirs = resolveConfigsDir();
  if (dirs.length === 0) {
    fail(
      "agents-runtime configs dir not found; set AGENTS_RUNTIME_CONFIGS_DIR or pass --config",
    );
  }

  let best;
  for (const dir of dirs) {
    for (const name of readdirSync(dir).filter((item) => item.endsWith(".json"))) {
      if (name === "_dispatcher.json") {
        continue;
      }
      const path = join(dir, name);
      let config;
      try {
        config = JSON.parse(readFileSync(path, "utf8"));
      } catch {
        continue;
      }
      const repoPaths = [
        config.workspace_path,
        config.repo?.path,
        ...(Array.isArray(config.repos) ? config.repos.map((repo) => repo.path) : []),
      ]
        .filter((value) => typeof value === "string")
        .map((value) => resolve(value));
      const worktreeBases = [
        config.repo?.worktree_base,
        ...(Array.isArray(config.repos) ? config.repos.map((repo) => repo.worktree_base) : []),
      ]
        .filter((value) => typeof value === "string")
        .map((value) => resolve(value));

      let score = 0;
      if (config.workspace_path && resolve(config.workspace_path) === root) {
        score = 4;
      } else if (config.repo?.path && resolve(config.repo.path) === root) {
        score = 3;
      } else if (repoPaths.includes(root)) {
        score = 2;
      } else if (worktreeBases.some((base) => isInside(root, base))) {
        score = 1;
      }
      if (score > (best?.score ?? 0)) {
        best = { config, path, score };
      }
    }
  }

  if (!best) {
    fail(
      `no project config matches ${root}; checked ${dirs.join(", ")}. ` +
        "Pass --config or set AGENTS_RUNTIME_CONFIGS_DIR.",
    );
  }
  return best;
}

function readJsonInput(args, projectRoot) {
  if (!args.input) {
    return {};
  }
  const path = isAbsolute(args.input) ? args.input : resolve(projectRoot, args.input);
  if (!existsSync(path)) {
    fail(`input file does not exist: ${path}`);
  }
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(`cannot parse ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function git(args, cwd) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : "";
}

function currentBranch(projectRoot, config) {
  const candidates = [
    projectRoot,
    config.repo?.path,
    ...(Array.isArray(config.repos) ? config.repos.map((repo) => repo.path) : []),
  ]
    .filter((value) => typeof value === "string")
    .map((value) => resolve(value));
  for (const cwd of candidates) {
    if (!existsSync(cwd)) {
      continue;
    }
    const branch = git(["branch", "--show-current"], cwd);
    if (branch) {
      return branch;
    }
    const sha = git(["rev-parse", "--short", "HEAD"], cwd);
    if (sha) {
      return `detached-${sha}`;
    }
  }
  return "";
}

function readDescription(args, input, projectRoot) {
  const file = args.descriptionFile ?? input.description_file;
  if (file) {
    const path = isAbsolute(file) ? file : resolve(projectRoot, file);
    if (!existsSync(path)) {
      fail(`description file does not exist: ${path}`);
    }
    return readFileSync(path, "utf8");
  }
  return args.description ?? input.description ?? "";
}

function readChecklist(args, input, projectRoot) {
  const items = [];
  const file = args.checklistFile ?? input.checklist_file;
  if (file) {
    const path = isAbsolute(file) ? file : resolve(projectRoot, file);
    if (!existsSync(path)) {
      fail(`checklist file does not exist: ${path}`);
    }
    const text = readFileSync(path, "utf8");
    if (path.toLowerCase().endsWith(".json")) {
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed)) {
        fail(`checklist JSON must be an array: ${path}`);
      }
      for (const item of parsed) {
        if (typeof item === "string" && item.trim()) {
          items.push({ name: item.trim(), checked: false });
        } else if (
          item &&
          typeof item === "object" &&
          typeof item.name === "string" &&
          item.name.trim()
        ) {
          items.push({ name: item.name.trim(), checked: item.checked === true });
        }
      }
    } else {
      for (const line of text.split(/\r?\n/)) {
        const checked = /^\s*[-*]\s*\[[xX]\]\s+(.+)$/.exec(line);
        const unchecked = /^\s*[-*]\s*\[\s\]\s+(.+)$/.exec(line);
        const plain = /^\s*[-*]\s+(.+)$/.exec(line);
        const value = checked?.[1] ?? unchecked?.[1] ?? plain?.[1];
        if (value) {
          items.push({ name: value.trim(), checked: checked !== null });
        }
      }
    }
  }
  if (Array.isArray(input.checklist)) {
    for (const item of input.checklist) {
      if (typeof item === "string" && item.trim()) {
        items.push({ name: item.trim(), checked: false });
      } else if (
        item &&
        typeof item === "object" &&
        typeof item.name === "string" &&
        item.name.trim()
      ) {
        items.push({ name: item.name.trim(), checked: item.checked === true });
      }
    }
  }
  for (const item of args.checklistItems) {
    if (item.trim()) {
      items.push({ name: item.trim(), checked: false });
    }
  }
  return items;
}

function safeAttachment(path) {
  const name = basename(path).toLowerCase();
  if (name === ".env" || name.startsWith(".env.") || name === "project-config.md") {
    fail(`refusing to attach secrets-like file: ${path}`);
  }
  if (name.endsWith(".pem") || name === "id_rsa" || name === "id_ed25519") {
    fail(`refusing to attach key file: ${path}`);
  }
}

function resolveAttachments(args, input, projectRoot) {
  const values = [...args.attachments, ...(Array.isArray(input.attachments) ? input.attachments : [])];
  return values.map((value) => {
    if (typeof value !== "string" || !value.trim()) {
      fail("attachment path must be a non-empty string");
    }
    const path = isAbsolute(value) ? value : resolve(projectRoot, value);
    if (!existsSync(path) || !statSync(path).isFile()) {
      fail(`attachment does not exist: ${path}`);
    }
    if (statSync(path).size > MAX_ATTACHMENT_BYTES) {
      fail(`attachment is larger than 10 MB: ${path}`);
    }
    safeAttachment(path);
    return path;
  });
}

function loadCredentials(config, projectRoot, projectConfigPath) {
  const keyName = config.trello?.api_key_env ?? "TRELLO_KEY";
  const tokenName = config.trello?.token_env ?? "TRELLO_TOKEN";
  if (process.env[keyName] && process.env[tokenName]) {
    return {
      key: process.env[keyName],
      token: process.env[tokenName],
      keyName,
      tokenName,
      sources: ["environment"],
    };
  }

  const configRoot = dirname(dirname(projectConfigPath));
  const files = [
    join(projectRoot, ".opencode", ".env.local"),
    join(projectRoot, ".env.local"),
    join(projectRoot, ".env"),
    join(configRoot, ".env"),
  ];
  const sources = [];
  for (const path of files) {
    if (!existsSync(path)) {
      continue;
    }
    const values = parseEnvFile(path);
    if (values[keyName] && values[tokenName]) {
      return {
        key: values[keyName],
        token: values[tokenName],
        keyName,
        tokenName,
        sources: [path],
      };
    }
    sources.push(path);
  }
  fail(
    `Trello credentials not found (${keyName}/${tokenName}); checked: ${sources.join(", ")}`,
  );
}

async function trello(path, { method = "GET", body, form, key, token }) {
  const url = new URL(`${API}${path}`);
  url.searchParams.set("key", key);
  url.searchParams.set("token", token);
  const init = { method };
  if (form) {
    init.body = form;
  } else if (body) {
    init.headers = { "content-type": "application/x-www-form-urlencoded" };
    init.body = new URLSearchParams(body);
  }
  let response = await fetch(url, init);
  if (response.status === 429) {
    const retry = Number(response.headers.get("retry-after") ?? "1");
    await new Promise((resolvePromise) => setTimeout(resolvePromise, Math.max(1, retry) * 1000));
    response = await fetch(url, init);
  }
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Trello ${method} ${path} failed: ${response.status} ${text.slice(0, 300)}`);
  }
  return response.json();
}

function listIdFor(config, list) {
  const id = config.trello?.lists?.[list];
  if (!id) {
    fail(`project ${config.project_id} has no Trello list "${list}"`);
  }
  return id;
}

function boardIdFor(config) {
  const id = config.trello?.board_id ?? config.board_id;
  if (!id) {
    fail(`project ${config.project_id} has no Trello board_id`);
  }
  return id;
}

async function ensureLabel({ boardId, branch, key, token }) {
  const labels = await trello(`/boards/${boardId}/labels?fields=name,color`, { key, token });
  const existing = labels.find(
    (label) => typeof label.name === "string" && label.name.toLowerCase() === branch.toLowerCase(),
  );
  if (existing) {
    return { id: existing.id, name: existing.name, created: false };
  }
  const created = await trello(`/boards/${boardId}/labels`, {
    method: "POST",
    body: { name: branch, color: "green" },
    key,
    token,
  });
  return { id: created.id, name: created.name, created: true };
}

async function findExistingCard({ boardId, listId, title, labelId, key, token }) {
  const cards = await trello(
    `/boards/${boardId}/cards?fields=name,idList,shortUrl,url,closed,idLabels`,
    { key, token },
  );
  return cards.find(
    (card) =>
      !card.closed &&
      card.idList === listId &&
      card.name.trim() === title.trim() &&
      Array.isArray(card.idLabels) &&
      card.idLabels.includes(labelId),
  );
}

async function addChecklist({ cardId, items, name, key, token }) {
  if (items.length === 0) {
    return null;
  }
  const checklist = await trello("/checklists", {
    method: "POST",
    body: { idCard: cardId, name },
    key,
    token,
  });
  const created = [];
  for (const [index, item] of items.entries()) {
    const checkItem = await trello(`/checklists/${checklist.id}/checkItems`, {
      method: "POST",
      body: { name: item.name, pos: index + 1 },
      key,
      token,
    });
    if (item.checked) {
      await trello(`/cards/${cardId}/checkItem/${checkItem.id}`, {
        method: "PUT",
        body: { state: "complete" },
        key,
        token,
      });
    }
    created.push({ id: checkItem.id, name: item.name, checked: item.checked });
  }
  return { id: checklist.id, name, items: created };
}

async function addAttachments({ cardId, paths, key, token }) {
  const attached = [];
  for (const path of paths) {
    const form = new FormData();
    form.append("file", new Blob([readFileSync(path)]), basename(path));
    const result = await trello(`/cards/${cardId}/attachments`, {
      method: "POST",
      form,
      key,
      token,
    });
    attached.push({ id: result.id, name: result.name, path });
  }
  return attached;
}

/** The disposable worktree branch shares the review branch name plus a suffix. */
function labelBranch(branch) {
  return branch.endsWith("-worktree")
    ? branch.slice(0, -"-worktree".length)
    : branch;
}

function printProject(project, branch) {
  console.log(
    JSON.stringify(
      {
        project_id: project.config.project_id,
        title: project.config.title,
        config_path: project.path,
        board_id: boardIdFor(project.config),
        lists: project.config.trello?.lists ?? {},
        checklist_name: project.config.trello?.checklist_name ?? "План",
        branch,
        label_name: labelBranch(branch),
        repo_path: project.config.repo?.path ?? null,
      },
      null,
      2,
    ),
  );
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const projectRoot = resolve(args.projectRoot);
  const input = readJsonInput(args, projectRoot);
  const project = discoverProject(projectRoot, args.config);
  const branch = args.branch ?? input.branch ?? currentBranch(projectRoot, project.config);
  const labelName = labelBranch(branch || "unknown-branch");

  if (args.printProject) {
    printProject(project, labelName);
    return;
  }

  if (!branch) {
    fail("cannot determine current git branch; pass --branch <name>");
  }

  const list = args.list ?? input.list;
  if (list !== "inbox" && list !== "bugfix") {
    fail('--list must be "inbox" or "bugfix"');
  }
  const title = (args.title ?? input.title ?? "").trim();
  if (!title) {
    fail("--title is required");
  }
  if (title.length > 500) {
    fail("title is too long; keep it under 500 characters");
  }

  const listId = listIdFor(project.config, list);
  const boardId = boardIdFor(project.config);
  const description = readDescription(args, input, projectRoot);
  if (description.length > MAX_DESCRIPTION) {
    fail(
      `description is ${description.length} characters; move the full text to an attached .md file`,
    );
  }
  const checklist = readChecklist(args, input, projectRoot);
  const attachments = resolveAttachments(args, input, projectRoot);
  const checklistName = project.config.trello?.requirements_checklist_name ?? "Требования";

  if (args.dryRun) {
    console.log(
      JSON.stringify(
        {
          dry_run: true,
          project_id: project.config.project_id,
          config_path: project.path,
          board_id: boardId,
          list,
          list_id: listId,
          branch,
          label_name: labelName,
          title,
          description_chars: description.length,
          checklist_name: checklistName,
          checklist,
          attachments,
          card_url: null,
        },
        null,
        2,
      ),
    );
    return;
  }

  const credentials = loadCredentials(project.config, projectRoot, project.path);
  const label = await ensureLabel({
    boardId,
    branch: labelName,
    key: credentials.key,
    token: credentials.token,
  });

  const existing = args.force
    ? undefined
    : await findExistingCard({
        boardId,
        listId,
        title,
        labelId: label.id,
        key: credentials.key,
        token: credentials.token,
      });
  if (existing) {
    console.log(
      JSON.stringify(
        {
          deduped: true,
          project_id: project.config.project_id,
          board_id: boardId,
          list,
          list_id: listId,
          branch,
          label_name: labelName,
          label,
          card: {
            id: existing.id,
            name: existing.name,
            shortUrl: existing.shortUrl,
            url: existing.url,
          },
        },
        null,
        2,
      ),
    );
    return;
  }

  const card = await trello("/cards", {
    method: "POST",
    body: {
      idList: listId,
      name: title,
      desc: description,
      idLabels: label.id,
      pos: args.pos === "bottom" ? "bottom" : "top",
    },
    key: credentials.key,
    token: credentials.token,
  });

  const checklistResult = await addChecklist({
    cardId: card.id,
    items: checklist,
    name: checklistName,
    key: credentials.key,
    token: credentials.token,
  });
  const uploaded = await addAttachments({
    cardId: card.id,
    paths: attachments,
    key: credentials.key,
    token: credentials.token,
  });

  console.log(
    JSON.stringify(
      {
        deduped: false,
        project_id: project.config.project_id,
        config_path: project.path,
        board_id: boardId,
        list,
        list_id: listId,
        branch,
        label_name: labelName,
        label,
        card: {
          id: card.id,
          name: card.name,
          shortUrl: card.shortUrl,
          url: card.url,
        },
        checklist: checklistResult,
        attachments: uploaded,
        credentials_source: credentials.sources[0],
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  fail(error instanceof Error ? error.message : String(error));
});
