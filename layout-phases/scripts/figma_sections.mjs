#!/usr/bin/env node
/**
 * Compact section outline for a saved Figma node JSON.
 * It does not decide phase boundaries: it only makes the visual sections
 * readable without dumping the whole node tree into the model context.
 *
 * Usage:
 *   node figma_sections.mjs <node.json> [--depth 1] [--json]
 */
import { readFileSync } from "node:fs";

const FRAME_TYPES = new Set([
  "FRAME",
  "SECTION",
  "COMPONENT",
  "COMPONENT_SET",
  "INSTANCE",
  "GROUP",
]);

function argValue(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) {
    return fallback;
  }
  const value = process.argv[index + 1];
  if (value === undefined || value.startsWith("--")) {
    return fallback;
  }
  return value;
}

function hasFlag(name) {
  return process.argv.includes(`--${name}`);
}

function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function findRoot(value) {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findRoot(item);
      if (found) {
        return found;
      }
    }
    return null;
  }
  if (!isObject(value)) {
    return null;
  }
  if (typeof value.id === "string" && (Array.isArray(value.children) || value.type)) {
    return value;
  }
  for (const key of ["node", "document", "data", "nodes", "file"]) {
    if (key in value) {
      const found = findRoot(value[key]);
      if (found) {
        return found;
      }
    }
  }
  return null;
}

function bbox(node) {
  const box = node.absoluteBoundingBox ?? node.absoluteRenderBounds ?? node.bbox;
  if (!isObject(box)) {
    return null;
  }
  const x = Number(box.x);
  const y = Number(box.y);
  const width = Number(box.width);
  const height = Number(box.height);
  if (![x, y, width, height].every(Number.isFinite)) {
    return null;
  }
  return { x, y, width, height };
}

function textPreview(node, limit = 3) {
  const texts = [];
  const walk = (value) => {
    if (!isObject(value) || texts.length >= limit) {
      return;
    }
    if (value.type === "TEXT" && typeof value.characters === "string") {
      const text = value.characters.replace(/\s+/g, " ").trim();
      if (text) {
        texts.push(text.slice(0, 48));
      }
    }
    if (Array.isArray(value.children)) {
      for (const child of value.children) {
        walk(child);
      }
    }
  };
  walk(node);
  return texts;
}

function imageCount(node) {
  let count = 0;
  const walk = (value) => {
    if (!isObject(value)) {
      return;
    }
    if (value.type === "IMAGE" || value.type === "IMAGE_FILL") {
      count += 1;
    }
    if (Array.isArray(value.fills)) {
      count += value.fills.filter((fill) => fill?.type === "IMAGE").length;
    }
    if (Array.isArray(value.children)) {
      for (const child of value.children) {
        walk(child);
      }
    }
  };
  walk(node);
  return count;
}

function visibleChildren(node) {
  return Array.isArray(node.children)
    ? node.children.filter((child) => isObject(child) && child.visible !== false)
    : [];
}

function collectSections(root, depth) {
  if (depth <= 0) {
    return [root];
  }
  const children = visibleChildren(root);
  if (children.length === 0) {
    return [root];
  }
  const sections = [];
  for (const child of children) {
    if (FRAME_TYPES.has(child.type) || bbox(child)) {
      sections.push(child);
      continue;
    }
    if (depth > 1) {
      sections.push(...collectSections(child, depth - 1));
    }
  }
  return sections;
}

function formatNumber(value) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function toRow(node, index) {
  const box = bbox(node);
  return {
    n: index + 1,
    id: String(node.id ?? ""),
    name: String(node.name ?? "(unnamed)"),
    type: String(node.type ?? "?"),
    x: box ? formatNumber(box.x) : "-",
    y: box ? formatNumber(box.y) : "-",
    width: box ? formatNumber(box.width) : "-",
    height: box ? formatNumber(box.height) : "-",
    children: visibleChildren(node).length,
    texts: textPreview(node).join(" | ") || "-",
    images: imageCount(node),
  };
}

function main() {
  const file = process.argv[2];
  if (!file || file.startsWith("--")) {
    process.stderr.write(
      "usage: figma_sections.mjs <node.json> [--depth 1] [--json]\n",
    );
    process.exit(2);
  }
  const depth = Math.max(1, Number(argValue("depth", "1")) || 1);
  const raw = JSON.parse(readFileSync(file, "utf8"));
  const root = findRoot(raw);
  if (!root) {
    process.stderr.write("could not find a Figma node with id/children\n");
    process.exit(3);
  }
  const sections = collectSections(root, depth);
  const rows = sections.map(toRow);

  if (hasFlag("json")) {
    process.stdout.write(
      `${JSON.stringify(
        {
          root: { id: root.id ?? null, name: root.name ?? null, type: root.type ?? null },
          sections: rows,
        },
        null,
        2,
      )}\n`,
    );
    return;
  }

  process.stdout.write(
    `root: ${root.name ?? "(unnamed)"} (${root.type ?? "?"}, id=${root.id ?? "?"})\n`,
  );
  process.stdout.write(
    `depth: ${depth}; sections: ${rows.length} (candidate phase boundaries, not a decision)\n\n`,
  );
  const header = [
    "#",
    "id",
    "name",
    "type",
    "x",
    "y",
    "w",
    "h",
    "children",
    "images",
    "texts",
  ];
  process.stdout.write(`| ${header.join(" | ")} |\n`);
  process.stdout.write(`|${header.map(() => "---").join("|")}|\n`);
  for (const row of rows) {
    const cells = [
      row.n,
      row.id,
      row.name,
      row.type,
      row.x,
      row.y,
      row.width,
      row.height,
      row.children,
      row.images,
      row.texts,
    ].map((cell) => String(cell).replaceAll("|", "\\|"));
    process.stdout.write(`| ${cells.join(" | ")} |\n`);
  }
  process.stdout.write(
    "\nUse these sections as candidates. Merge always-changing blocks and split a section that contains more than one visual region.\n",
  );
}

main();
