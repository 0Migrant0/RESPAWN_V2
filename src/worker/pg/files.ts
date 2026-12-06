// The portal stores one small object today: the e-wallet payment QR. On the
// Sites deployment that lives in R2 (`FILES`). A Vercel function has no R2
// bucket, and the object is small and private, so here it lives in the same
// Postgres database as the rest of the portal's data. The interface is the
// slice of R2Bucket the worker uses: put(key, bytes, { httpMetadata }), get, delete.
import type { PgDatabase } from './database'

const MAX_CHUNK = 0x8000

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let index = 0; index < bytes.length; index += MAX_CHUNK)
    binary += String.fromCharCode(...bytes.subarray(index, index + MAX_CHUNK))
  return btoa(binary)
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

export type StoredObject = {
  body: Uint8Array
  httpMetadata: { contentType?: string }
}

export class PgFiles {
  private ensured: Promise<void> | null = null

  constructor(private readonly db: PgDatabase) {}

  /** The table is created on first use, beside the portal's own schema. */
  private ensure(): Promise<void> {
    if (!this.ensured) {
      this.ensured = this.db
        .prepare(
          `CREATE TABLE IF NOT EXISTS app_files (
             key          TEXT PRIMARY KEY,
             content_type TEXT,
             bytes_base64 TEXT NOT NULL,
             updated_at   TEXT NOT NULL
           )`,
        )
        .run()
        .then(() => undefined)
        .catch((error) => {
          this.ensured = null
          throw error
        })
    }
    return this.ensured
  }

  async put(
    key: string,
    value: ArrayBuffer | Uint8Array,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<void> {
    await this.ensure()
    const bytes = value instanceof Uint8Array ? value : new Uint8Array(value)
    await this.db
      .prepare(
        `INSERT INTO app_files (key, content_type, bytes_base64, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (key) DO UPDATE SET
           content_type = excluded.content_type,
           bytes_base64 = excluded.bytes_base64,
           updated_at = excluded.updated_at`,
      )
      .bind(key, options?.httpMetadata?.contentType ?? null, toBase64(bytes), new Date().toISOString())
      .run()
  }

  async get(key: string): Promise<StoredObject | null> {
    await this.ensure()
    const row = await this.db
      .prepare('SELECT content_type, bytes_base64 FROM app_files WHERE key = ?')
      .bind(key)
      .first<{ content_type: string | null; bytes_base64: string }>()
    if (!row) return null
    return {
      body: fromBase64(row.bytes_base64),
      httpMetadata: { contentType: row.content_type ?? undefined },
    }
  }

  async delete(key: string): Promise<void> {
    await this.ensure()
    await this.db.prepare('DELETE FROM app_files WHERE key = ?').bind(key).run()
  }
}
