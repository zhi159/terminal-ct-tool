const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
const keyCache = new Map();

function getCryptoApi() {
  if (!globalThis.crypto?.subtle) {
    throw new Error("WebCrypto is not available");
  }

  return globalThis.crypto;
}

function normalizeSecret(secret) {
  return String(secret ?? "").trim();
}

function toUint8Array(value) {
  if (value instanceof Uint8Array) {
    return value;
  }

  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }

  if (typeof Buffer !== "undefined" && Buffer.isBuffer(value)) {
    return new Uint8Array(value);
  }

  return textEncoder.encode(String(value ?? ""));
}

function toUtf8String(raw) {
  if (typeof raw === "string") {
    return raw;
  }

  return textDecoder.decode(toUint8Array(raw));
}

function toBase64(bytes) {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }

  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary);
}

function fromBase64(value) {
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(value, "base64"));
  }

  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  return bytes;
}

async function getAesKey(secret) {
  const normalizedSecret = normalizeSecret(secret);
  if (!normalizedSecret) {
    throw new Error("secure transport secret is missing");
  }

  if (!keyCache.has(normalizedSecret)) {
    keyCache.set(
      normalizedSecret,
      (async () => {
        const cryptoApi = getCryptoApi();
        const digest = await cryptoApi.subtle.digest("SHA-256", textEncoder.encode(normalizedSecret));
        return cryptoApi.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
      })()
    );
  }

  return keyCache.get(normalizedSecret);
}

function buildPlainMessage(type, payload = {}) {
  return JSON.stringify({
    type,
    ...payload
  });
}

function isSecureTransportEnabled(transport) {
  return Boolean(transport?.enabled === true && normalizeSecret(transport?.secret));
}

export function encodeMessage(type, payload = {}, transport = null) {
  const plainText = buildPlainMessage(type, payload);
  if (!isSecureTransportEnabled(transport)) {
    return plainText;
  }

  return (async () => {
    const cryptoApi = getCryptoApi();
    const iv = cryptoApi.getRandomValues(new Uint8Array(12));
    const key = await getAesKey(transport.secret);
    const encrypted = await cryptoApi.subtle.encrypt(
      {
        name: "AES-GCM",
        iv
      },
      key,
      textEncoder.encode(plainText)
    );

    return JSON.stringify({
      type: "secure.frame",
      secure: true,
      alg: "AES-256-GCM",
      iv: toBase64(iv),
      data: toBase64(new Uint8Array(encrypted))
    });
  })();
}

export function decodeMessage(raw, transport = null) {
  try {
    const parsed = JSON.parse(toUtf8String(raw));
    if (!parsed || typeof parsed !== "object" || typeof parsed.type !== "string") {
      return null;
    }

    if (parsed.type !== "secure.frame") {
      return parsed;
    }

    if (!normalizeSecret(transport?.secret)) {
      return null;
    }

    return (async () => {
      const key = await getAesKey(transport.secret);
      const decrypted = await getCryptoApi().subtle.decrypt(
        {
          name: "AES-GCM",
          iv: fromBase64(String(parsed.iv || ""))
        },
        key,
        fromBase64(String(parsed.data || ""))
      );
      const inner = JSON.parse(textDecoder.decode(new Uint8Array(decrypted)));
      if (!inner || typeof inner !== "object" || typeof inner.type !== "string") {
        return null;
      }

      return inner;
    })();
  } catch {
    return null;
  }
}

export function makeSessionKey(machineId, sessionId) {
  return `${machineId}::${sessionId}`;
}
