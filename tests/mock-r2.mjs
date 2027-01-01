// In-memory stand-in for a Cloudflare R2 bucket binding (subset used by FlipHub).
// Supports get/head/put (with onlyIf etag preconditions)/list (prefix, cursor, limit)/delete.
import { createHash } from "node:crypto";

function toBytes(value) {
  if (value === null || value === undefined) return new Uint8Array(0);
  if (typeof value === "string") return new TextEncoder().encode(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
  throw new Error("Unsupported R2 put body in mock");
}

export class MockR2 {
  constructor() { this.store = new Map(); this.ops = { get: 0, put: 0, list: 0, delete: 0, head: 0 }; this.failPuts = false; this.failPutPrefix = ""; }
  _object(key, rec, withBody) {
    const bytes = rec.bytes;
    const obj = {
      key, size: bytes.byteLength, etag: rec.etag, httpEtag: `"${rec.etag}"`, uploaded: new Date(rec.uploaded),
      httpMetadata: Object.assign({}, rec.httpMetadata), customMetadata: Object.assign({}, rec.customMetadata)
    };
    if (withBody) {
      obj.body = new Blob([bytes]).stream();
      obj.text = async () => new TextDecoder().decode(bytes);
      obj.json = async () => JSON.parse(new TextDecoder().decode(bytes));
      obj.arrayBuffer = async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    }
    return obj;
  }
  _check(onlyIf, rec) {
    if (!onlyIf) return true;
    // Workers R2 also accepts a Headers object with conditional headers (If-None-Match: * = create only).
    if (typeof Headers !== "undefined" && onlyIf instanceof Headers) { const h = onlyIf; onlyIf = {}; if (h.get("If-Match")) onlyIf.etagMatches = h.get("If-Match"); if (h.get("If-None-Match")) onlyIf.etagDoesNotMatch = h.get("If-None-Match"); }
    if (onlyIf.etagMatches !== undefined) { if (!rec || rec.etag !== String(onlyIf.etagMatches).replace(/"/g, "")) return false; }
    if (onlyIf.etagDoesNotMatch !== undefined) { if (rec && (onlyIf.etagDoesNotMatch === "*" || rec.etag === String(onlyIf.etagDoesNotMatch).replace(/"/g, ""))) return false; }
    return true;
  }
  async get(key, options) {
    this.ops.get += 1;
    const rec = this.store.get(key);
    if (!rec) return null;
    if (options && options.onlyIf && !this._check(options.onlyIf, rec)) return this._object(key, rec, false);
    return this._object(key, rec, true);
  }
  async head(key) { this.ops.head += 1; const rec = this.store.get(key); return rec ? this._object(key, rec, false) : null; }
  async put(key, value, options) {
    this.ops.put += 1;
    if (this.failPuts || (this.failPutPrefix && String(key).startsWith(this.failPutPrefix))) throw new Error("Mock R2 put failure");
    options = options || {};
    const existing = this.store.get(key);
    if (!this._check(options.onlyIf, existing)) return null;
    const bytes = toBytes(value);
    const etag = createHash("md5").update(bytes).update(String(Date.now() + Math.random())).digest("hex");
    const rec = { bytes, etag, uploaded: Date.now(), httpMetadata: options.httpMetadata || {}, customMetadata: options.customMetadata || {} };
    this.store.set(key, rec);
    return this._object(key, rec, false);
  }
  async delete(keys) {
    this.ops.delete += 1;
    (Array.isArray(keys) ? keys : [keys]).forEach((k) => this.store.delete(k));
  }
  async list(options) {
    this.ops.list += 1;
    options = options || {};
    const prefix = options.prefix || "";
    const limit = Math.min(1000, options.limit || 1000);
    const keys = [...this.store.keys()].filter((k) => k.startsWith(prefix)).sort();
    const start = options.cursor ? Number(options.cursor) : 0;
    const slice = keys.slice(start, start + limit);
    const truncated = start + limit < keys.length;
    return { objects: slice.map((k) => this._object(k, this.store.get(k), false)), truncated, cursor: truncated ? String(start + limit) : undefined, delimitedPrefixes: [] };
  }
  keys(prefix) { return [...this.store.keys()].filter((k) => k.startsWith(prefix || "")).sort(); }
  textOf(key) { const rec = this.store.get(key); return rec ? new TextDecoder().decode(rec.bytes) : null; }
}
