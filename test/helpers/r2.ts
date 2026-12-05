// In-memory R2Bucket mock for Vitest.

export type StoredShot = {
  key: string;
  bytes: Uint8Array;
  httpMetadata?: R2HTTPMetadata;
  customMetadata?: Record<string, string>;
};

export type R2MockOptions = {
  failPut?: boolean;
  failDelete?: boolean;
  failGet?: boolean;
};

export type R2Mock = {
  bucket: R2Bucket;
  objects: Map<string, StoredShot>;
  puts: StoredShot[];
  gets: string[];
  heads: string[];
  deletes: string[];
};

function toBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) {
    return new Uint8Array(value);
  }
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (typeof value === "string") {
    return new TextEncoder().encode(value);
  }
  throw new Error("Unsupported R2 mock value");
}

function streamFromBytes(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(bytes));
      controller.close();
    },
  });
}

export function createR2Mock(options: R2MockOptions = {}): R2Mock {
  const objects = new Map<string, StoredShot>();
  const puts: StoredShot[] = [];
  const gets: string[] = [];
  const heads: string[] = [];
  const deletes: string[] = [];

  const bucket = {
    async put(key: string, value: unknown, putOptions?: R2PutOptions) {
      if (options.failPut) {
        throw new Error("mock R2 put failed");
      }
      const bytes = toBytes(value);
      const entry: StoredShot = { key, bytes };
      if (putOptions?.httpMetadata !== undefined) {
        entry.httpMetadata = putOptions.httpMetadata as R2HTTPMetadata;
      }
      if (putOptions?.customMetadata !== undefined) {
        entry.customMetadata = putOptions.customMetadata;
      }
      objects.set(key, entry);
      puts.push(entry);
      return {
        key,
        size: bytes.byteLength,
        httpMetadata: entry.httpMetadata,
        customMetadata: entry.customMetadata,
      };
    },

    async head(key: string) {
      heads.push(key);
      if (options.failGet) {
        throw new Error("mock R2 head failed");
      }
      const entry = objects.get(key);
      if (entry === undefined) {
        return null;
      }
      return {
        key: entry.key,
        size: entry.bytes.byteLength,
        httpEtag: `"etag-${entry.key}"`,
        httpMetadata: entry.httpMetadata,
        customMetadata: entry.customMetadata,
      };
    },

    async get(key: string) {
      gets.push(key);
      if (options.failGet) {
        throw new Error("mock R2 get failed");
      }
      const entry = objects.get(key);
      if (entry === undefined) {
        return null;
      }
      return {
        key: entry.key,
        size: entry.bytes.byteLength,
        httpEtag: `"etag-${entry.key}"`,
        httpMetadata: entry.httpMetadata,
        customMetadata: entry.customMetadata,
        body: streamFromBytes(entry.bytes),
      };
    },

    async delete(keys: string | string[]) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const key of list) {
        deletes.push(key);
      }
      if (options.failDelete) {
        throw new Error("mock R2 delete failed");
      }
      for (const key of list) {
        objects.delete(key);
      }
    },
  } as unknown as R2Bucket;

  return { bucket, objects, puts, gets, heads, deletes };
}
