const alphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const base = BigInt(alphabet.length);

function digits(value) {
  let result = "";
  do {
    result = alphabet[Number(value % base)] + result;
    value /= base;
  } while (value);
  return result;
}

function layout(guide) {
  if (guide.schemaVersion !== 3 || !guide.version) {
    throw new Error("这份指南不支持恢复选择，请打开分享者使用的版本。");
  }
  // An ordered subset is empty, or it starts with one item and any subset of the rest.
  const counts = [1n];
  let capacity = 1n;
  for (const { pool } of guide.groups) {
    while (counts.length <= pool.length) {
      const n = counts.length;
      counts.push(1n + BigInt(n) * counts[n - 1]);
    }
    capacity *= counts[pool.length];
  }

  // Three visible version digits and one checksum seed. Only a link carries the full version.
  let mark = 0;
  for (const char of guide.version) mark = (mark * 257 + char.codePointAt(0)) % alphabet.length ** 4;
  const tag = digits(BigInt(mark)).padStart(4, alphabet[0]);
  return {
    counts,
    capacity,
    width: digits(capacity - 1n).length,
    prefix: tag.slice(1),
    seed: alphabet.indexOf(tag[0]),
  };
}

function checkDigit(payload, seed) {
  let sum = seed;
  for (let i = 0; i < payload.length; i++) {
    sum += alphabet.indexOf(payload[i]) * (2 + (i % (alphabet.length - 2)));
  }
  return alphabet[sum % alphabet.length];
}

function encode(guide, rows) {
  const { counts, width, prefix, seed } = layout(guide);
  if (!Array.isArray(rows) || rows.length !== guide.groups.length) {
    throw new Error("安排分组与这份指南不一致。");
  }
  let value = 0n;
  for (const [i, { pool }] of guide.groups.entries()) {
    const row = rows[i];
    if (!Array.isArray(row)) throw new Error("缺少一组安排，请重新选择。");
    const remaining = pool.slice();
    let rank = 0n;
    for (const id of row) {
      const index = remaining.indexOf(id);
      if (index < 0) throw new Error("活动重复或不属于当前分组，请核对选择。");
      remaining.splice(index, 1);
      rank += 1n + BigInt(index) * counts[remaining.length];
    }
    value = value * counts[pool.length] + rank;
  }
  const payload = prefix + digits(value).padStart(width, alphabet[0]);
  return payload + checkDigit(payload, seed);
}

function decode(guide, code) {
  const { counts, capacity, width, prefix, seed } = layout(guide);
  if (typeof code !== "string" || /[^a-zA-Z2-9\s-]/.test(code)) {
    throw new Error("短码只能使用数字 2–9 和英文字母，字母 I、L、O 除外。");
  }
  const clean = code.replace(/[\s-]/g, "").toUpperCase();
  if (/[ILO]/.test(clean)) throw new Error("短码中没有字母 I、L、O，请核对输入。");
  if (!clean.startsWith(prefix)) {
    throw new Error("短码与这份指南的版本不符，请核对输入或使用完整分享链接。");
  }
  if (clean.length !== width + 4) throw new Error(`这份指南的短码应为 ${width + 4} 位。`);
  const payload = clean.slice(0, -1);
  if (checkDigit(payload, seed) !== clean.at(-1)) {
    throw new Error("短码校验未通过，请核对输入或使用完整分享链接。");
  }
  let value = 0n;
  for (const char of payload.slice(3)) value = value * base + BigInt(alphabet.indexOf(char));
  if (value >= capacity) throw new Error("短码中的安排超出这份指南的范围。");

  const rows = [];
  for (let i = guide.groups.length - 1; i >= 0; i--) {
    const remaining = guide.groups[i].pool.slice();
    let rank = value % counts[remaining.length];
    value /= counts[remaining.length];
    const row = [];
    while (rank > 0n) {
      rank--;
      const block = counts[remaining.length - 1];
      row.push(remaining.splice(Number(rank / block), 1)[0]);
      rank %= block;
    }
    rows[i] = row;
  }
  return rows;
}

function page(href) {
  if (!URL.canParse(href)) throw new Error("无法识别这个分享链接，请复制完整地址。");
  const url = new URL(href);
  if (!["file:", "http:", "https:"].includes(url.protocol)) {
    throw new Error("请使用本地指南文件或网页链接。");
  }
  return url;
}

function link(guide, rows, baseURL) {
  const url = page(baseURL);
  url.username = "";
  url.password = "";
  url.search = "";
  url.hash = new URLSearchParams({ v: guide.version, s: encode(guide, rows) }).toString();
  return url.href;
}

function parse(guide, href) {
  const params = new URLSearchParams(page(href).hash.slice(1));
  if (!params.has("v") && !params.has("s")) return null;
  const version = params.get("v");
  const code = params.get("s");
  if (!version || !code || params.size !== 2) {
    throw new Error("分享链接不完整或格式有误，请重新复制。");
  }
  if (guide.version !== version) throw new Error("这里没有分享时的指南版本，请用同一版指南打开。");
  const rows = decode(guide, code);
  return rows;
}

export { encode, decode, link, parse };
