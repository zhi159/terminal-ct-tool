const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
const keyCache = new Map();

function getCryptoApi() {
  if (!window.crypto?.subtle) {
    throw new Error("WebCrypto is not available");
  }

  return window.crypto;
}

function normalizeSecret(secret) {
  return String(secret ?? "").trim();
}

function toUtf8String(raw) {
  if (typeof raw === "string") {
    return raw;
  }

  if (raw instanceof ArrayBuffer) {
    return textDecoder.decode(new Uint8Array(raw));
  }

  if (raw instanceof Uint8Array) {
    return textDecoder.decode(raw);
  }

  return String(raw ?? "");
}

function toBase64(bytes) {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary);
}

function fromBase64(value) {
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

function isSecureTransportEnabled(transport) {
  return Boolean(transport?.enabled === true && normalizeSecret(transport?.secret));
}

export function supportsSecureTransport() {
  return Boolean(window.isSecureContext && window.crypto?.subtle);
}

export function encodeMessage(type, payload = {}, transport = null) {
  const plainText = JSON.stringify({
    type,
    ...payload
  });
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
