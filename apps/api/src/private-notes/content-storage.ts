import { createHash, randomUUID } from "node:crypto";
import { chmod, link, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";

const objectUriPattern = /^arden-private-object:\/\/([0-9a-f-]{36})(\.pdf)?$/i;

export type StoredContent = { sourceUri: string; contentHash: string; mimeType: "text/plain" | "application/pdf"; contentSizeBytes: number };

export interface PrivateContentStorage {
  write(body: string): Promise<StoredContent>;
  read(sourceUri: string, expectedHash: string): Promise<string>;
  writePdf(bytes: Buffer): Promise<StoredContent>;
  readPdf(sourceUri: string, expectedHash: string): Promise<Buffer>;
  remove(sourceUri: string): Promise<void>;
}

export class LocalPrivateContentStorage implements PrivateContentStorage {
  private readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  async write(body: string): Promise<StoredContent> {
    const objectId = randomUUID();
    const destination = this.objectPath(objectId);
    const temporary = `${destination}.pending`;
    await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") await chmod(this.root, 0o700);
    const handle = await open(temporary, "wx", 0o600);
    try {
      await handle.writeFile(body, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, destination);
    if (process.platform !== "win32") {
      const directory = await open(dirname(destination), "r");
      try { await directory.sync(); }
      finally { await directory.close(); }
    }
    return {
      sourceUri: `arden-private-object://${objectId}`,
      contentHash: createHash("sha256").update(body, "utf8").digest("hex"),
      mimeType: "text/plain",
      contentSizeBytes: Buffer.byteLength(body, "utf8"),
    };
  }

  async writePdf(bytes: Buffer, reservedObjectId?: string): Promise<StoredContent> {
    const objectId = reservedObjectId ?? randomUUID();
    const sourceUri = `arden-private-object://${objectId}.pdf`;
    const contentHash = createHash("sha256").update(bytes).digest("hex");
    const destination = this.objectPathFromUri(sourceUri);
    const temporary = `${destination}.${randomUUID()}.pending`;
    await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") await chmod(this.root, 0o700);
    try {
      const handle = await open(temporary, "wx", 0o600);
      try {
        await handle.writeFile(bytes);
        await handle.sync();
      } finally {
        await handle.close();
      }
      if (reservedObjectId === undefined) {
        await rename(temporary, destination);
      } else {
        // A migration retry may find the previously staged object. Never overwrite it.
        try {
          await link(temporary, destination);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
          await this.readPdf(sourceUri, contentHash);
        }
      }
    } finally {
      await rm(temporary, { force: true });
    }
    if (process.platform !== "win32") {
      const directory = await open(dirname(destination), "r");
      try { await directory.sync(); }
      finally { await directory.close(); }
    }
    return { sourceUri, contentHash, mimeType: "application/pdf",
      contentSizeBytes: bytes.byteLength };
  }

  async read(sourceUri: string, expectedHash: string): Promise<string> {
    if (sourceUri.endsWith(".pdf")) throw new Error("PDF cannot be read as text");
    const body = await readFile(this.objectPathFromUri(sourceUri), "utf8");
    const actualHash = createHash("sha256").update(body, "utf8").digest("hex");
    if (actualHash !== expectedHash) throw new Error("Private content integrity check failed");
    return body;
  }

  async readPdf(sourceUri: string, expectedHash: string): Promise<Buffer> {
    if (!sourceUri.endsWith(".pdf")) throw new Error("Invalid PDF reference");
    const bytes = await readFile(this.objectPathFromUri(sourceUri));
    if (createHash("sha256").update(bytes).digest("hex") !== expectedHash) {
      throw new Error("Private content integrity check failed");
    }
    return bytes;
  }

  async remove(sourceUri: string): Promise<void> {
    await rm(this.objectPathFromUri(sourceUri), { force: true });
  }

  async removeForPurge(sourceUri: string): Promise<void> {
    await this.remove(sourceUri);
    if (process.platform === "win32") return;
    const directory = await open(this.root, "r").catch(error => {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return null;
    });
    if (directory) {
      try { await directory.sync(); }
      finally { await directory.close(); }
    }
  }

  private objectPathFromUri(sourceUri: string): string {
    const match = objectUriPattern.exec(sourceUri);
    if (!match) throw new Error("Invalid private content reference");
    return this.objectPath(match[1], match[2] ? ".pdf" : ".txt");
  }

  private objectPath(objectId: string, extension: ".txt" | ".pdf" = ".txt"): string {
    const path = resolve(this.root, `${objectId}${extension}`);
    if (!path.startsWith(`${this.root}${sep}`)) throw new Error("Invalid private content path");
    return join(this.root, `${objectId}${extension}`);
  }
}
