import { createHash } from "node:crypto";
import { execFile as execFileCallback } from "node:child_process";
import { lstat, readFile, readdir } from "node:fs/promises";
import { extname, join, posix } from "node:path";
import { promisify } from "node:util";

const execFile = promisify(execFileCallback);
const maximumFiles = 200;
const maximumBytes = 4 * 1024 * 1024;

export interface SurfaceManifest {
  title?: string;
  summary?: string;
}

export interface SpaceDocumentMetadata {
  title: string;
  summary?: string;
}

export async function hashDirectory(directory: string): Promise<string> {
  const hash = createHash("sha256");
  const visit = async (current: string, relative: string): Promise<void> => {
    const entries = await readdir(current, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const childRelative = relative === "" ? entry.name : `${relative}/${entry.name}`;
      const child = join(current, entry.name);
      hash.update(childRelative);
      if (entry.isDirectory()) await visit(child, childRelative);
      else if (entry.isFile()) hash.update(await readFile(child));
    }
  };
  await visit(directory, "");
  return hash.digest("hex");
}

export async function validatePlainSurface(directory: string): Promise<void> {
  let files = 0;
  let bytes = 0;
  const scripts: string[] = [];
  const htmlFiles: Array<{ path: string; relative: string }> = [];
  const visit = async (current: string, relativeRoot = ""): Promise<void> => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const child = join(current, entry.name);
      const relative = relativeRoot === "" ? entry.name : `${relativeRoot}/${entry.name}`;
      if (entry.isSymbolicLink()) throw new Error("surface files cannot contain symbolic links");
      if (entry.isDirectory()) {
        await visit(child, relative);
        continue;
      }
      if (!entry.isFile()) throw new Error("surface files must be regular files");
      const info = await lstat(child);
      if ([".js", ".mjs", ".cjs"].includes(extname(child).toLowerCase())) scripts.push(child);
      if (extname(child).toLowerCase() === ".html") htmlFiles.push({ path: child, relative });
      files++;
      bytes += info.size;
      if (files > maximumFiles) throw new Error(`surface exceeds ${maximumFiles} files`);
      if (bytes > maximumBytes) throw new Error(`surface exceeds ${maximumBytes} bytes`);
    }
  };
  await visit(directory);

  const index = htmlFiles.find((file) => file.relative === "index.html");
  if (index === undefined) throw new Error("plain surface is missing index.html");
  const htmlPaths = new Set(htmlFiles.map((file) => file.relative));
  for (const file of htmlFiles) {
    const html = await readFile(file.path, "utf8");
    if (!/<head(?:\s|>)/i.test(html)) throw new Error(`${file.relative} is missing a head element`);
    if (!/<body(?:\s|>)/i.test(html)) throw new Error(`${file.relative} is missing a body element`);
    validateChatTrigger(html, file.relative);
    validateAgentRequest(html, file.relative);
    if (file.relative !== "index.html") validatePreviousNavigation(html, file.relative, htmlPaths);
  }
  const [metadata, manifest] = await Promise.all([
    readSpaceDocumentMetadata(directory),
    readSurfaceManifest(directory),
  ]);
  if (manifest.title !== metadata.title) {
    throw new Error("index.html ayati-space-title metadata must match surface.json title");
  }
  if (metadata.summary !== undefined && manifest.summary !== metadata.summary) {
    throw new Error("index.html ayati-space-summary metadata must match surface.json summary");
  }
  for (const script of scripts) {
    await execFile(process.execPath, ["--check", script], {
      cwd: directory,
      timeout: 5_000,
      maxBuffer: 256 * 1024,
    });
  }
}

function validateAgentRequest(html: string, relative: string): void {
  let requests = 0;
  for (const element of htmlElements(html, "button")) {
    const attributes = htmlAttributes(element.attributes);
    if (attributes.get("data-ayati-action") !== "agent.request") continue;
    requests++;
    if (attributes.get("type")?.toLowerCase() !== "button") {
      throw new Error(`${relative} agent.request trigger must use type="button"`);
    }
    const id = attributes.get("data-ayati-id")?.trim() ?? "";
    if (!/^[a-zA-Z0-9](?:[a-zA-Z0-9._:-]{0,98}[a-zA-Z0-9])?$/.test(id)) {
      throw new Error(`${relative} agent.request trigger must have a stable data-ayati-id`);
    }
    if (attributes.has("hidden") || attributes.get("aria-hidden")?.toLowerCase() === "true") {
      throw new Error(`${relative} agent.request trigger must be user-visible`);
    }
    const style = attributes.get("style") ?? "";
    if (/(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)(?:\s*!important)?\s*(?:;|$)/i.test(style)) {
      throw new Error(`${relative} agent.request trigger must be user-visible`);
    }
    const label = attributes.get("aria-label")?.trim() || visibleText(element.content);
    if (label === "") throw new Error(`${relative} agent.request trigger must have a visible label`);
    const request = attributes.get("data-ayati-request")?.trim() ?? "";
    if (request === "" || request.length > 2_000) {
      throw new Error(`${relative} agent.request trigger must have data-ayati-request of at most 2000 characters`);
    }
    const context = attributes.get("data-ayati-context")?.trim() ?? "";
    if (context === "" || context.length > 500) {
      throw new Error(`${relative} agent.request trigger must have data-ayati-context of at most 500 characters`);
    }
  }
  if (requests === 0) {
    throw new Error(`${relative} is missing the required data-ayati-action="agent.request" button`);
  }
}

function validatePreviousNavigation(html: string, relative: string, htmlPaths: ReadonlySet<string>): void {
  let previousLinks = 0;
  for (const element of htmlElements(html, "a")) {
    const attributes = htmlAttributes(element.attributes);
    if (attributes.get("data-ayati-navigation") !== "previous") continue;
    previousLinks++;
    if (attributes.has("hidden") || attributes.get("aria-hidden")?.toLowerCase() === "true") {
      throw new Error(`${relative} previous-page link must be user-visible`);
    }
    const style = attributes.get("style") ?? "";
    if (/(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)(?:\s*!important)?\s*(?:;|$)/i.test(style)) {
      throw new Error(`${relative} previous-page link must be user-visible`);
    }
    const label = attributes.get("aria-label")?.trim() || visibleText(element.content);
    if (label === "") throw new Error(`${relative} previous-page link must have a visible label`);
    const href = attributes.get("href")?.trim() ?? "";
    const target = previousRoute(relative, href);
    if (target === relative) throw new Error(`${relative} previous-page route cannot point to itself`);
    if (!htmlPaths.has(target)) {
      throw new Error(`${relative} previous-page route ${JSON.stringify(href)} does not resolve to an existing HTML page`);
    }
  }
  if (previousLinks === 0) {
    throw new Error(`${relative} is missing the required data-ayati-navigation="previous" link`);
  }
}

function previousRoute(relative: string, href: string): string {
  if (href === "") throw new Error(`${relative} previous-page link must have an href`);
  let route: string;
  try {
    route = decodeURIComponent(href.split(/[?#]/, 1)[0] ?? "");
  } catch {
    throw new Error(`${relative} previous-page route is malformed`);
  }
  if (
    route === ""
    || route.includes("\\")
    || route.startsWith("/")
    || /^[a-z][a-z0-9+.-]*:/i.test(route)
  ) {
    throw new Error(`${relative} previous-page route must be a relative HTML path inside the Space`);
  }
  const target = posix.normalize(posix.join(posix.dirname(relative), route));
  if (target === ".." || target.startsWith("../") || posix.extname(target).toLowerCase() !== ".html") {
    throw new Error(`${relative} previous-page route must be a relative HTML path inside the Space`);
  }
  return target;
}

function visibleText(html: string): string {
  return decodeHtmlAttribute(html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

function validateChatTrigger(html: string, relative: string): void {
  let triggers = 0;
  for (const tag of htmlTags(html, "button")) {
    const attributes = htmlAttributes(tag);
    if (attributes.get("data-ayati-action") !== "chat.open") continue;
    triggers++;
    if (attributes.get("type")?.toLowerCase() !== "button") {
      throw new Error(`${relative} chat.open trigger must use type="button"`);
    }
    const id = attributes.get("data-ayati-id")?.trim() ?? "";
    if (!/^[a-zA-Z0-9](?:[a-zA-Z0-9._:-]{0,98}[a-zA-Z0-9])?$/.test(id)) {
      throw new Error(`${relative} chat.open trigger must have a stable data-ayati-id`);
    }
    const context = attributes.get("data-ayati-context")?.trim() ?? "";
    if (context === "" || context.length > 500) {
      throw new Error(`${relative} chat.open trigger must have data-ayati-context of at most 500 characters`);
    }
    const placeholder = attributes.get("data-ayati-placeholder")?.trim() ?? "";
    if (placeholder === "" || placeholder.length > 160) {
      throw new Error(`${relative} chat.open trigger must have data-ayati-placeholder of at most 160 characters`);
    }
  }
  if (triggers === 0) {
    throw new Error(`${relative} is missing the required data-ayati-action="chat.open" button`);
  }
}

export async function readSurfaceManifest(directory: string): Promise<SurfaceManifest> {
  try {
    const value = JSON.parse(await readFile(join(directory, "surface.json"), "utf8")) as unknown;
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new Error("surface.json must contain an object");
    }
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (key !== "title" && key !== "summary") {
        throw new Error(`surface.json contains unknown field ${JSON.stringify(key)}`);
      }
    }
    if (record.title !== undefined && (typeof record.title !== "string" || record.title.trim() === "")) {
      throw new Error("surface.json title must be a non-empty string");
    }
    if (record.summary !== undefined && (typeof record.summary !== "string" || record.summary.trim() === "")) {
      throw new Error("surface.json summary must be a non-empty string");
    }
    return {
      ...(typeof record.title === "string" && record.title.trim() !== ""
        ? { title: record.title.trim().slice(0, 120) }
        : {}),
      ...(typeof record.summary === "string" && record.summary.trim() !== ""
        ? { summary: record.summary.trim().slice(0, 500) }
        : {}),
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}

export async function readSpaceDocumentMetadata(directory: string): Promise<SpaceDocumentMetadata> {
  const html = await readFile(join(directory, "index.html"), "utf8");
  const values = new Map<string, string>();
  for (const tag of htmlTags(html, "meta")) {
    const attributes = htmlAttributes(tag);
    const name = attributes.get("name")?.toLowerCase();
    if (name !== "ayati-space-title" && name !== "ayati-space-summary") continue;
    if (values.has(name)) throw new Error(`index.html contains more than one ${name} metadata element`);
    const content = attributes.get("content")?.trim() ?? "";
    if (content === "") throw new Error(`${name} metadata must have non-empty content`);
    values.set(name, content);
  }
  const title = values.get("ayati-space-title");
  if (title === undefined) {
    throw new Error('index.html must contain <meta name="ayati-space-title" content="...">');
  }
  if (title.length > 120) throw new Error("ayati-space-title metadata exceeds 120 characters");
  const summary = values.get("ayati-space-summary");
  if (summary !== undefined && summary.length > 500) {
    throw new Error("ayati-space-summary metadata exceeds 500 characters");
  }
  return { title, ...(summary === undefined ? {} : { summary }) };
}

function htmlTags(html: string, tagName: string): string[] {
  const tags: string[] = [];
  const lower = html.toLowerCase();
  const prefix = `<${tagName}`;
  let cursor = 0;
  while (cursor < html.length) {
    const start = lower.indexOf(prefix, cursor);
    if (start === -1) break;
    const boundary = lower[start + prefix.length];
    if (boundary !== undefined && !/[\s/>]/.test(boundary)) {
      cursor = start + prefix.length;
      continue;
    }
    let quote = "";
    let end = start + prefix.length;
    for (; end < html.length; end++) {
      const character = html[end]!;
      if (quote !== "") {
        if (character === quote) quote = "";
      } else if (character === "\"" || character === "'") {
        quote = character;
      } else if (character === ">") {
        tags.push(html.slice(start + prefix.length, end));
        end++;
        break;
      }
    }
    cursor = Math.max(end, start + prefix.length);
  }
  return tags;
}

function htmlElements(html: string, tagName: string): Array<{ attributes: string; content: string }> {
  const elements: Array<{ attributes: string; content: string }> = [];
  const lower = html.toLowerCase();
  const opening = `<${tagName}`;
  const closing = `</${tagName}`;
  let cursor = 0;
  while (cursor < html.length) {
    const start = lower.indexOf(opening, cursor);
    if (start === -1) break;
    const boundary = lower[start + opening.length];
    if (boundary !== undefined && !/[\s/>]/.test(boundary)) {
      cursor = start + opening.length;
      continue;
    }
    let quote = "";
    let openingEnd = start + opening.length;
    for (; openingEnd < html.length; openingEnd++) {
      const character = html[openingEnd]!;
      if (quote !== "") {
        if (character === quote) quote = "";
      } else if (character === "\"" || character === "'") {
        quote = character;
      } else if (character === ">") {
        break;
      }
    }
    let closeStart = lower.indexOf(closing, openingEnd + 1);
    while (closeStart !== -1) {
      const closeBoundary = lower[closeStart + closing.length];
      if (closeBoundary === undefined || /[\s>]/.test(closeBoundary)) break;
      closeStart = lower.indexOf(closing, closeStart + closing.length);
    }
    if (openingEnd >= html.length || closeStart === -1) {
      cursor = Math.max(openingEnd + 1, start + opening.length);
      continue;
    }
    elements.push({
      attributes: html.slice(start + opening.length, openingEnd),
      content: html.slice(openingEnd + 1, closeStart),
    });
    cursor = closeStart + closing.length;
  }
  return elements;
}

function htmlAttributes(source: string): Map<string, string> {
  const attributes = new Map<string, string>();
  let cursor = 0;
  while (cursor < source.length) {
    while (/\s|\//.test(source[cursor] ?? "")) cursor++;
    const nameStart = cursor;
    while (/[^\s=/>]/.test(source[cursor] ?? "")) cursor++;
    if (cursor === nameStart) break;
    const name = source.slice(nameStart, cursor).toLowerCase();
    while (/\s/.test(source[cursor] ?? "")) cursor++;
    let value = "";
    if (source[cursor] === "=") {
      cursor++;
      while (/\s/.test(source[cursor] ?? "")) cursor++;
      const quote = source[cursor];
      if (quote === "\"" || quote === "'") {
        cursor++;
        const valueStart = cursor;
        while (cursor < source.length && source[cursor] !== quote) cursor++;
        value = source.slice(valueStart, cursor);
        if (source[cursor] === quote) cursor++;
      } else {
        const valueStart = cursor;
        while (/[^\s>]/.test(source[cursor] ?? "")) cursor++;
        value = source.slice(valueStart, cursor);
      }
    }
    if (!attributes.has(name)) attributes.set(name, decodeHtmlAttribute(value));
  }
  return attributes;
}

function decodeHtmlAttribute(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (entity, key: string) => {
    const normalized = key.toLowerCase();
    if (normalized === "amp") return "&";
    if (normalized === "lt") return "<";
    if (normalized === "gt") return ">";
    if (normalized === "quot") return "\"";
    if (normalized === "apos") return "'";
    const radix = normalized.startsWith("#x") ? 16 : 10;
    const digits = normalized.slice(radix === 16 ? 2 : 1);
    const point = Number.parseInt(digits, radix);
    return Number.isSafeInteger(point) ? String.fromCodePoint(point) : entity;
  });
}
