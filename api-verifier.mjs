import { realpathSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { timingSafeEqual, createHash, createHmac } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
const HEX_HASH = /^[a-f0-9]{64}$/;
const digest = (...parts) => createHash("sha256").update(Buffer.concat(parts)).digest("hex");
function hashLeaf(canonical) {
  return digest(Buffer.from([0]), Buffer.from(canonical, "utf8"));
}
function hashNode(left, right) {
  if (!HEX_HASH.test(left) || !HEX_HASH.test(right)) throw new TypeError("Invalid Merkle node hash.");
  return digest(Buffer.from([1]), Buffer.from(left, "hex"), Buffer.from(right, "hex"));
}
function verifyProof(proof) {
  try {
    if (!proof || !proof.leaf || !Array.isArray(proof.siblings) || !HEX_HASH.test(proof.root)) return false;
    const leaf = proof.leaf;
    if (typeof leaf.clientSeed !== "string" || typeof leaf.outcomeId !== "string" || !HEX_HASH.test(leaf.serverHash) || !Number.isSafeInteger(leaf.timestamp) || leaf.timestamp < 0) return false;
    if (proof.outcomeId !== void 0 && proof.outcomeId !== leaf.outcomeId) return false;
    if (proof.date !== void 0) {
      if (typeof proof.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(proof.date)) return false;
      const start = Date.parse(proof.date + "T00:00:00Z");
      if (!Number.isFinite(start) || new Date(start).toISOString().slice(0, 10) !== proof.date || leaf.timestamp < start || leaf.timestamp >= start + 864e5) return false;
      if (proof.publishedAt !== void 0 && (!Number.isSafeInteger(proof.publishedAt) || proof.publishedAt < start + 864e5)) return false;
    }
    const canonical = `${leaf.outcomeId}|${leaf.serverHash}|${leaf.clientSeed}|${leaf.timestamp}`;
    if (leaf.canonical !== canonical || leaf.hash !== hashLeaf(canonical)) return false;
    if (!Number.isSafeInteger(proof.index) || !Number.isSafeInteger(proof.leafCount) || proof.index < 0 || proof.index >= proof.leafCount) return false;
    const height = Math.ceil(Math.log2(proof.leafCount));
    if (proof.treeHeight !== height || proof.siblings.length !== height) return false;
    let hash = leaf.hash;
    let index = proof.index;
    let width = proof.leafCount;
    for (const sibling of proof.siblings) {
      const position = index % 2 ? "left" : "right";
      if (sibling.position !== position || !HEX_HASH.test(sibling.hash)) return false;
      if (index % 2 === 0 && index + 1 === width && sibling.hash !== hash) return false;
      hash = position === "left" ? hashNode(sibling.hash, hash) : hashNode(hash, sibling.hash);
      index = Math.floor(index / 2);
      width = Math.ceil(width / 2);
    }
    return timingSafeEqual(Buffer.from(hash, "hex"), Buffer.from(proof.root, "hex"));
  } catch {
    return false;
  }
}
const algorithm = "hmac-sha256-v1";
const endpoints = Object.freeze(["floats", "ints", "shuffle", "pick", "bytes", "dice", "gaussian"]);
class ApiError extends Error {
  constructor(status, message, code) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    if (code !== void 0) this.code = code;
  }
}
const invalid = (message) => {
  throw new ApiError(400, message);
};
const sha256 = (text) => createHash("sha256").update(text, "utf8").digest("hex");
function number(value, name, minimum, maximum, fallback, integer2 = false) {
  if (value === void 0) return fallback;
  if (typeof value === "string") {
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) invalid(`${name} must be a finite number.`);
    value = Number(value);
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum || value > maximum || integer2 && !Number.isSafeInteger(value)) {
    invalid(`${name} must be ${integer2 ? "a safe integer" : "a finite number"} between ${minimum} and ${maximum}.`);
  }
  return value;
}
const integer = (value, name, min, max, fallback) => number(value, name, min, max, fallback, true);
function list(value, name) {
  if (typeof value === "string") {
    if (value.trim().startsWith("[")) {
      try {
        value = JSON.parse(value);
      } catch {
        invalid(`${name} must be a JSON array or comma-separated list.`);
      }
    } else value = value.split(",").map((item) => item.trim());
  }
  if (!Array.isArray(value) || value.length < 1 || value.length > 1e3) invalid(`${name} must contain 1 to 1000 entries.`);
  return value;
}
function items(value) {
  const result = list(value, "items");
  if (result.some((item) => !((typeof item === "string" || typeof item === "number" && Number.isFinite(item)) && String(item).length <= 256))) {
    invalid("Each item must be a string or finite number of at most 256 characters.");
  }
  if (Buffer.byteLength(JSON.stringify(result), "utf8") > 32768) invalid("items must be at most 32 KiB in JSON.");
  return [...result];
}
const fieldNames = {
  floats: ["count"],
  ints: ["count", "min", "max"],
  shuffle: ["items"],
  pick: ["items", "weights"],
  bytes: ["count", "encoding"],
  dice: ["notation"],
  gaussian: ["count", "distribution", "mean", "stddev", "lambda"]
};
function normalizeDraw(endpoint, params) {
  if (!endpoints.includes(endpoint)) invalid("Unknown generation endpoint.");
  if (!params || typeof params !== "object" || Array.isArray(params) || ![Object.prototype, null].includes(Object.getPrototypeOf(params))) invalid("params must be an object.");
  const allowed = /* @__PURE__ */ new Set(["clientSeed", ...fieldNames[endpoint]]);
  if (Object.keys(params).some((name) => !allowed.has(name))) invalid("Unknown generation parameter.");
  if (typeof params.clientSeed !== "string" || !params.clientSeed.trim() || !params.clientSeed.isWellFormed() || [...params.clientSeed].length > 256 || /[\u0000-\u001f\u007f]/u.test(params.clientSeed)) {
    invalid("clientSeed must contain 1 to 256 well-formed characters without controls.");
  }
  const normalized = { clientSeed: params.clientSeed };
  const count = () => integer(params.count, "count", 1, 100, 1);
  switch (endpoint) {
    case "floats":
      return { ...normalized, count: count() };
    case "ints": {
      const min = integer(params.min, "min", 0, Number.MAX_SAFE_INTEGER, 0);
      const max = integer(params.max, "max", 1, Number.MAX_SAFE_INTEGER, 4294967295);
      if (min > max) invalid("min must be at most max.");
      return { ...normalized, count: count(), min, max };
    }
    case "shuffle":
      return { ...normalized, items: items(params.items) };
    case "pick": {
      const values = items(params.items);
      if (params.weights === void 0) return { ...normalized, items: values };
      const weights = list(params.weights, "weights").map((value) => number(value, "weight", 0, Number.MAX_VALUE));
      if (weights.length !== values.length) invalid("Provide one weight per item.");
      const total = weights.reduce((sum, value) => sum + value, 0);
      if (!Number.isFinite(total) || total <= 0) invalid("Weights must have a finite positive sum.");
      return { ...normalized, items: values, weights };
    }
    case "bytes": {
      const encoding = params.encoding === void 0 ? "hex" : params.encoding;
      if (!["hex", "base64"].includes(encoding)) invalid("encoding must be hex or base64.");
      return { ...normalized, count: integer(params.count, "count", 1, 1024, 32), encoding };
    }
    case "dice": {
      if (typeof params.notation !== "string") invalid("notation is required.");
      const parsed = /^(\d{1,3})d(\d{1,7})([+-]\d{1,7})?$/i.exec(params.notation);
      if (!parsed) invalid("Use dice notation NdM, NdM+K or NdM-K.");
      integer(Number(parsed[1]), "dice count", 1, 100);
      integer(Number(parsed[2]), "dice sides", 2, 1e6);
      integer(Number(parsed[3] ?? 0), "modifier", -1e6, 1e6);
      return { ...normalized, notation: `${Number(parsed[1])}d${Number(parsed[2])}${parsed[3] ? `${Number(parsed[3]) >= 0 ? "+" : ""}${Number(parsed[3])}` : ""}` };
    }
    case "gaussian": {
      const distribution = params.distribution === void 0 ? "normal" : params.distribution;
      if (!["normal", "exponential", "poisson"].includes(distribution)) invalid("distribution must be normal, exponential or poisson.");
      if (distribution === "normal") {
        if (params.lambda !== void 0) invalid("lambda is only used for exponential and poisson.");
        const mean = number(params.mean, "mean", -1e12, 1e12, 0);
        const stddev = number(params.stddev, "stddev", Number.MIN_VALUE, 1e12, 1);
        return { ...normalized, count: count(), distribution, mean, stddev };
      }
      if (params.mean !== void 0 || params.stddev !== void 0) invalid("mean and stddev are only used for normal.");
      const lambda = number(params.lambda, "lambda", Number.MIN_VALUE, distribution === "poisson" ? 100 : Number.MAX_VALUE, 1);
      return { ...normalized, count: count(), distribution, lambda };
    }
  }
}
function stream(serverSeed, clientSeed, cursor, nonce) {
  if (typeof serverSeed !== "string" || !serverSeed.length) throw new TypeError("serverSeed must be a nonempty string.");
  if (![cursor, nonce].every((value) => Number.isSafeInteger(value) && value >= 0)) throw new RangeError("cursor and nonce must be nonnegative safe integers.");
  let block = Buffer.alloc(0), offset = 0, counter = 0;
  function byte() {
    if (offset >= block.length) {
      if (!Number.isSafeInteger(counter)) throw new Error("RNG stream exhausted.");
      block = createHmac("sha256", serverSeed).update(JSON.stringify([`provable-api/${algorithm}`, clientSeed, cursor, nonce, counter++])).digest();
      offset = 0;
    }
    return block[offset++];
  }
  function word() {
    let result = byte() & 31;
    for (let index = 1; index < 7; index++) result = result * 256 + byte();
    return result;
  }
  function bounded(bound) {
    const size = 9007199254740992n, width = BigInt(bound), limit = size - size % width;
    for (let attempt = 0; attempt < 1024; attempt++) {
      const candidate = BigInt(word());
      if (candidate < limit) return Number(candidate % width);
    }
    throw new Error("RNG stream exceeded rejection limit.");
  }
  function bigBounded(bound) {
    if (bound === 1n) return 0n;
    const bits = (bound - 1n).toString(2).length, bytes = Math.ceil(bits / 8);
    const mask = (1 << bits - (bytes - 1) * 8) - 1;
    for (let attempt = 0; attempt < 1024; attempt++) {
      let candidate = BigInt(byte() & mask);
      for (let i = 1; i < bytes; i++) candidate = candidate * 256n + BigInt(byte());
      if (candidate < bound) return candidate;
    }
    throw new Error("RNG stream exceeded rejection limit.");
  }
  return { byte, bounded, bigBounded, unit: () => word() / 9007199254740992 };
}
function exactWeights(weights) {
  const bytes = new DataView(new ArrayBuffer(8));
  const values = weights.map((weight) => {
    bytes.setFloat64(0, weight, false);
    const bits = bytes.getBigUint64(0, false), exponent = Number(bits >> 52n & 2047n);
    const fraction = bits & (1n << 52n) - 1n;
    return exponent === 0 ? fraction : (1n << 52n | fraction) << BigInt(exponent - 1);
  });
  const gcd = (a, b) => {
    while (b) [a, b] = [b, a % b];
    return a;
  };
  const divisor = values.reduce(gcd, 0n);
  return values.map((value) => value / divisor);
}
function generateDraw(endpoint, normalized, { serverSeed, cursor, nonce }) {
  const rng = stream(serverSeed, normalized.clientSeed, cursor, nonce);
  const { count, min, max, encoding, distribution, mean, stddev, lambda } = normalized;
  switch (endpoint) {
    case "floats":
      return { outcome: Array.from({ length: count }, rng.unit), count };
    case "ints":
      return { outcome: Array.from({ length: count }, () => min + rng.bounded(BigInt(max) - BigInt(min) + 1n)), count, min, max };
    case "shuffle": {
      const outcome = [...normalized.items];
      for (let i = outcome.length - 1; i > 0; i--) {
        const j = rng.bounded(i + 1);
        [outcome[i], outcome[j]] = [outcome[j], outcome[i]];
      }
      return { outcome, count: outcome.length };
    }
    case "pick": {
      let index;
      if (!normalized.weights) index = rng.bounded(normalized.items.length);
      else {
        const weights = exactWeights(normalized.weights);
        const target = rng.bigBounded(weights.reduce((sum, weight) => sum + weight, 0n));
        let accumulated = 0n;
        index = weights.findLastIndex((weight) => weight > 0n);
        for (let i = 0; i < weights.length; i++) {
          accumulated += weights[i];
          if (target < accumulated) {
            index = i;
            break;
          }
        }
      }
      return { outcome: normalized.items[index], index, count: 1, ...normalized.weights ? { weights: [...normalized.weights] } : {} };
    }
    case "bytes":
      return { outcome: Buffer.from(Array.from({ length: count }, rng.byte)).toString(encoding), count, encoding };
    case "dice": {
      const parts = /^(\d+)d(\d+)([+-]\d+)?$/.exec(normalized.notation);
      const diceCount = Number(parts[1]), sides = Number(parts[2]), modifier = Number(parts[3] ?? 0);
      const rolls = Array.from({ length: diceCount }, () => 1 + rng.bounded(sides));
      return { outcome: { notation: normalized.notation, rolls, modifier, total: rolls.reduce((sum, value) => sum + value, modifier) }, count: diceCount, sides, modifier };
    }
    case "gaussian": {
      let sample = function() {
        if (distribution === "normal") {
          return mean + stddev * Math.sqrt(-2 * Math.log(1 - rng.unit())) * Math.cos(2 * Math.PI * rng.unit());
        }
        if (distribution === "exponential") {
          const value = -Math.log1p(-rng.unit()) / lambda;
          if (!Number.isFinite(value)) invalid("lambda is too small for a finite exponential sample.");
          return value;
        }
        const target = rng.unit();
        let probability = Math.exp(-lambda), cumulative = probability;
        const budget = Math.max(50, Math.ceil(4 * lambda + 50));
        for (let value = 0; value < budget; value++) {
          if (target <= cumulative) return value;
          probability *= lambda / (value + 1);
          cumulative += probability;
        }
        throw new Error("Poisson sampler exhausted its finite budget.");
      };
      return {
        outcome: Array.from({ length: count }, sample),
        count,
        distribution,
        ...distribution === "normal" ? { mean, stddev } : { lambda }
      };
    }
    default:
      invalid("Unknown generation endpoint.");
  }
}
const sorted = (value) => Array.isArray(value) ? value.map(sorted) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])])) : value;
function privateDrawSeed(master, endpoint, params, cursor, nonce) {
  return createHmac("sha256", master).update(JSON.stringify(["random-al/private-draw-v2", endpoint, sorted(params), cursor, nonce])).digest("hex");
}
const replayFields = ["outcome", "count", "min", "max", "sides", "modifier", "encoding", "weights", "index", "distribution", "mean", "stddev", "lambda"];
const isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);
const has = (value, key) => Object.hasOwn(value, key);
function verifyOutcome(record, serverSeedOrRotation) {
  const common = isObject(record) ? Object.fromEntries(
    ["shortId", "clientSeed", "serverHash", "algorithm", "cursor", "nonce", "endpoint", "created", "permalink", "mode"].filter((key) => has(record, key)).map((key) => [key, record[key]])
  ) : {};
  const result = (status, reason) => ({ verified: status === "verified", status, reason, ...common });
  try {
    if (!isObject(record) || typeof record.serverHash !== "string" || !/^[a-f0-9]{64}$/.test(record.serverHash)) {
      return result("mismatch", "The record has no valid SHA-256 server commitment.");
    }
    if (typeof record.clientSeed !== "string" || ![record.cursor, record.nonce].every((value) => Number.isSafeInteger(value) && value >= 0)) {
      return result("mismatch", "The record has an invalid client seed, cursor, or nonce.");
    }
    let seed;
    if (serverSeedOrRotation === void 0) {
      seed = record.serverSeed;
      if (seed === void 0 || seed === null) return result("committed", "The commitment is recorded; supply the revealed server seed to replay the result.");
    } else if (typeof serverSeedOrRotation === "string") {
      seed = serverSeedOrRotation;
    } else if (isObject(serverSeedOrRotation) && isObject(serverSeedOrRotation.revealed)) {
      const reveal = serverSeedOrRotation.revealed;
      if (record.privacyVersion === 2 && record.chainHash) {
        if (reveal.serverHash !== record.chainHash || sha256(reveal.serverSeed) !== record.chainHash) return result("mismatch", "The rotation reveal belongs to a different private chain.");
        seed = privateDrawSeed(reveal.serverSeed, record.endpoint, record.params, record.cursor, record.nonce);
      } else {
        if (reveal.serverHash !== record.serverHash) return result("mismatch", "The rotation reveal belongs to a different server commitment.");
        seed = reveal.serverSeed;
      }
    } else {
      return result("mismatch", "Reveal evidence must be a server seed or a rotation response.");
    }
    if (typeof seed !== "string" || !seed.length || !seed.isWellFormed() || sha256(seed) !== record.serverHash) {
      return result("mismatch", "The revealed seed does not match the original server commitment.");
    }
    if (record.serverSeed !== void 0 && record.serverSeed !== null && record.serverSeed !== seed) {
      return result("mismatch", "The embedded server seed conflicts with the supplied reveal.");
    }
    if (record.algorithm !== algorithm || !endpoints.includes(record.endpoint)) {
      return result("revealed", "The revealed seed matches the commitment, but this algorithm or endpoint is unsupported for replay.");
    }
    const normalized = normalizeDraw(record.endpoint, record.params);
    if (!isDeepStrictEqual(normalized, record.params)) return result("mismatch", "The recorded parameters are not in their canonical validated form.");
    if (normalized.clientSeed !== record.clientSeed) return result("mismatch", "The public client seed differs from the recorded generation parameters.");
    const reproduced = generateDraw(record.endpoint, normalized, { serverSeed: seed, cursor: record.cursor, nonce: record.nonce });
    for (const field of replayFields) {
      if (has(reproduced, field) !== has(record, field) || has(reproduced, field) && !isDeepStrictEqual(reproduced[field], record[field])) {
        return result("mismatch", `The recorded ${field} differs from the independently replayed result.`);
      }
    }
    return result("verified", "The revealed seed matches the commitment and reproduces the outcome and generator metadata.");
  } catch {
    return result("mismatch", "The record could not be replayed from its validated parameters and reveal.");
  }
}
function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error("Could not read a valid JSON verification file.");
  }
}
function runVerification(args) {
  if (args.length === 3 && args[0] === "--commit") {
    const commitment = readJson(args[1]);
    const record = readJson(args[2]);
    const commitmentMatches = typeof commitment?.commitId === "string" && commitment.commitId.length > 0 && typeof commitment.serverHash === "string" && /^[a-f0-9]{64}$/.test(commitment.serverHash) && record?.commitId === commitment.commitId && record?.serverHash === commitment.serverHash;
    if (!commitmentMatches) return { verdict: { verified: false, status: "mismatch", commitmentMatches: false, reason: "The result does not match the saved commitment ID and hash." }, exitCode: 1 };
    const verdict2 = { ...verifyOutcome(record), commitmentMatches: true };
    return { verdict: verdict2, exitCode: verdict2.verified ? 0 : 1 };
  }
  if (args.length === 2 && args[0] === "--merkle") {
    const verified = verifyProof(readJson(args[1]));
    return { verdict: { verified, status: verified ? "verified" : "mismatch", reason: verified ? "The canonical leaf and inclusion path match the supplied Merkle root." : "The Merkle inclusion proof is invalid." }, exitCode: verified ? 0 : 1 };
  }
  if (args.length < 1 || args.length > 2 || args[0].startsWith("--")) {
    throw new Error("Usage: node api-verifier.mjs outcome.json [rotation.json], --commit commitment.json outcome.json, or --merkle proof.json");
  }
  const verdict = verifyOutcome(readJson(args[0]), args[1] === void 0 ? void 0 : readJson(args[1]));
  return { verdict, exitCode: verdict.verified ? 0 : 1 };
}
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(resolve(process.argv[1]))).href) {
  try {
    const { verdict, exitCode } = runVerification(process.argv.slice(2));
    console.log(JSON.stringify(verdict, null, 2));
    process.exitCode = exitCode;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
export {
  runVerification,
  verifyOutcome
};
