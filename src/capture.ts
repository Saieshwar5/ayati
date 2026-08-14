export class BoundedCapture {
  readonly #limit: number;
  readonly #headLimit: number;
  readonly #tailLimit: number;
  #head = Buffer.alloc(0);
  #tail = Buffer.alloc(0);
  #total = 0;

  constructor(limit: number) {
    if (!Number.isSafeInteger(limit) || limit <= 0) {
      throw new Error("capture limit must be a positive integer");
    }
    this.#limit = limit;
    this.#headLimit = Math.floor(limit / 2);
    this.#tailLimit = limit - this.#headLimit;
  }

  append(chunk: Buffer): void {
    this.#total += chunk.length;
    let remaining = chunk;

    if (this.#head.length < this.#headLimit) {
      const take = Math.min(this.#headLimit - this.#head.length, remaining.length);
      this.#head = Buffer.concat([this.#head, remaining.subarray(0, take)]);
      remaining = remaining.subarray(take);
    }

    if (remaining.length === 0 || this.#tailLimit === 0) return;
    if (remaining.length >= this.#tailLimit) {
      this.#tail = Buffer.from(remaining.subarray(remaining.length - this.#tailLimit));
      return;
    }

    const combined = Buffer.concat([this.#tail, remaining]);
    this.#tail = combined.subarray(Math.max(0, combined.length - this.#tailLimit));
  }

  get bytes(): number {
    return this.#total;
  }

  get truncated(): boolean {
    return this.#total > this.#limit;
  }

  text(): string {
    if (!this.truncated) {
      return Buffer.concat([this.#head, this.#tail]).toString("utf8");
    }
    const omitted = this.#total - this.#head.length - this.#tail.length;
    return `${this.#head.toString("utf8")}\n... ${omitted} bytes omitted ...\n${this.#tail.toString("utf8")}`;
  }
}
