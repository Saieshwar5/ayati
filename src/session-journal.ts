import { appendFile, chmod, mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";

export interface JournalRecord {
  version: 1;
  seq: number;
  timestamp: string;
  session_id: string;
  type: string;
  run_id?: string;
  data: Record<string, unknown>;
}

export class SessionJournal {
  readonly #records: JournalRecord[];
  #sequence: number;
  #pending = Promise.resolve();

  private constructor(
    readonly path: string,
    readonly sessionId: string,
    records: JournalRecord[],
  ) {
    this.#records = records;
    this.#sequence = records.at(-1)?.seq ?? 0;
  }

  static async open(path: string, sessionId = "local"): Promise<SessionJournal> {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    let raw = "";
    try {
      raw = await readFile(path, "utf8");
      await chmod(path, 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    return new SessionJournal(path, sessionId, decodeJournal(raw));
  }

  append(type: string, data: Record<string, unknown>, runId?: string): void {
    const record: JournalRecord = {
      version: 1,
      seq: ++this.#sequence,
      timestamp: new Date().toISOString(),
      session_id: this.sessionId,
      type,
      ...(runId === undefined ? {} : { run_id: runId }),
      data,
    };
    this.#records.push(record);
    const line = `${JSON.stringify(record)}\n`;
    this.#pending = this.#pending.then(() => appendFile(this.path, line, { encoding: "utf8", mode: 0o600 }));
  }

  records(limit = 100): readonly JournalRecord[] {
    return this.#records.slice(-Math.max(0, limit));
  }

  async flush(): Promise<void> {
    await this.#pending;
  }
}

function decodeJournal(raw: string): JournalRecord[] {
  const lines = raw.split("\n");
  const records: JournalRecord[] = [];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]?.trim() ?? "";
    if (line === "") continue;
    try {
      const value = JSON.parse(line) as unknown;
      if (!isRecord(value) || value.version !== 1 || !Number.isSafeInteger(value.seq)
        || typeof value.timestamp !== "string" || typeof value.session_id !== "string"
        || typeof value.type !== "string" || !isRecord(value.data)) {
        throw new Error("invalid journal record");
      }
      records.push(value as unknown as JournalRecord);
    } catch (error) {
      const isLastContent = lines.slice(index + 1).every((remaining) => remaining.trim() === "");
      if (!isLastContent) throw new Error(`invalid session journal line ${index + 1}`, { cause: error });
    }
  }
  return records.sort((left, right) => left.seq - right.seq);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
