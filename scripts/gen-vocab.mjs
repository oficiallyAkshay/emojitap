#!/usr/bin/env node
/**
 * scripts/gen-vocab.mjs — regenerates everything under data/.
 *
 * Reads emojibase and emojibase-data from the pinned devDependencies and
 * fetches the Telegram Bot API docs at run time. Nothing here is a runtime dependency — the committed JSON under
 * data/ is what ships.
 *
 * data/maintainer-picks.json (picked-outcome counts from the maintainer's own
 * production picker logs) is not reproducible from this repo: those logs live
 * only on the maintainer's own machine. When EMOJITAP_PRODUCTION_PICKS_DIR
 * points at that log directory, this script rescans it and rewrites the
 * fixture; otherwise it reads the fixture as committed and leaves it alone.
 * Either way, data/vocab.json's removed_maintainer_picks is recomputed fresh
 * against the current vocab.
 *
 * Deliberately does not use Unicode's emoji frequency page: its terms of use
 * restrict republishing and it is not a Unicode Data File, so no rows, rank,
 * quotes or fetch from it belong here (owner ruling 2026-10-11).
 *
 * Usage: node scripts/gen-vocab.mjs
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LATEST_EMOJI_VERSION } from "emojibase";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = join(ROOT, "data");
mkdirSync(join(DATA, "surfaces"), { recursive: true });
const now = () => new Date().toISOString();
const log = (msg) => process.stdout.write(`[${now()}] ${msg}\n`);

// ---------------------------------------------------------------------------
// Fetch helpers
// ---------------------------------------------------------------------------

async function fetchText(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
  return res.text();
}

const require = createRequire(import.meta.url);
const readJson = (specifier) => JSON.parse(readFileSync(require.resolve(specifier), "utf8"));

const stripVs16 = (s) => s.replaceAll("️", "");

// ---------------------------------------------------------------------------
// Emojibase index: hexcode -> metadata, VS16-stripped emoji string -> hexcode
// ---------------------------------------------------------------------------

function buildEmojibaseIndex(entries, iamcal) {
  const hexMap = new Map();
  const emojiMap = new Map();
  const nameOf = (hexcode) => {
    const v = iamcal[hexcode];
    if (v == null) return null;
    return Array.isArray(v) ? v[0] : v;
  };
  for (const e of entries) {
    hexMap.set(e.hexcode, {
      hexcode: e.hexcode,
      group: e.group,
      subgroup: e.subgroup,
      order: e.order,
      version: e.version,
      tags: e.tags ?? [],
    });
    emojiMap.set(stripVs16(e.emoji), e.hexcode);
    for (const skin of e.skins ?? []) {
      if (!hexMap.has(skin.hexcode)) {
        hexMap.set(skin.hexcode, {
          hexcode: skin.hexcode,
          group: e.group,
          subgroup: e.subgroup,
          order: e.order,
          version: skin.version,
          tags: e.tags ?? [],
          parentHexcode: e.hexcode,
        });
      }
      emojiMap.set(stripVs16(skin.emoji), skin.hexcode);
    }
  }
  return { hexMap, emojiMap, nameOf };
}

const MALE_SUFFIX = "-200D-2642-FE0F";
const FEMALE_SUFFIX = "-200D-2640-FE0F";
const GENDER_PREFIXES = ["1F468-200D-", "1F469-200D-"];

/** Collapse a skin-tone and/or man/woman variant down to its gender-neutral, non-skin-tone hexcode. */
function resolveBaseHexcode(hexMap, hexcode) {
  const info = hexMap.get(hexcode);
  if (!info) return hexcode;
  const base = info.parentHexcode ?? hexcode;
  for (const suffix of [MALE_SUFFIX, FEMALE_SUFFIX]) {
    if (base.endsWith(suffix)) {
      const candidate = base.slice(0, -suffix.length);
      return hexMap.has(candidate) ? candidate : base;
    }
  }
  for (const prefix of GENDER_PREFIXES) {
    if (base.startsWith(prefix)) {
      const candidate = `1F9D1-200D-${base.slice(prefix.length)}`;
      return hexMap.has(candidate) ? candidate : base;
    }
  }
  return base;
}

// ---------------------------------------------------------------------------
// Telegram Bot API — ReactionTypeEmoji allowed list
// ---------------------------------------------------------------------------

function parseTelegramReactions(html) {
  const start = html.indexOf('name="reactiontypeemoji"');
  const end = html.indexOf("<h4", start + 10);
  const section = html.slice(start, end);
  const chars = [...section.matchAll(/alt="([^"]+)"/g)].map((m) => m[1]);
  if (chars.length === 0) throw new Error("no Telegram reaction emoji found; page layout changed");
  return [...new Set(chars)];
}

// ---------------------------------------------------------------------------
// Production picks: the maintainer's picker logs, 2026-10-03..10, outcome "picked"
// ---------------------------------------------------------------------------

const PRODUCTION_PICKS_DIR_ENV = "EMOJITAP_PRODUCTION_PICKS_DIR";

/** Throws if `logDir` doesn't exist or can't be read — a requested rescan fails loudly, never silently. */
function scanProductionPicks(logDir, fromDate, toDate) {
  const counts = new Map();
  const files = readdirSync(logDir).filter((f) => {
    const m = f.match(/^loop-worker\.(\d{4}-\d{2}-\d{2})\.\d+\.jsonl$/);
    return m && m[1] >= fromDate && m[1] <= toDate;
  });
  for (const file of files) {
    const lines = readFileSync(join(logDir, file), "utf8").split("\n");
    for (const line of lines) {
      if (!line.includes('"decider-pick"')) continue;
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      if (entry.outcome !== "picked" || !entry.emoji) continue;
      counts.set(entry.emoji, (counts.get(entry.emoji) ?? 0) + 1);
    }
  }
  return counts;
}

// ---------------------------------------------------------------------------
// Blocklist and look-alikes — generalised from the maintainer's prior
// blocklist script, read-only.
// ---------------------------------------------------------------------------

// The maintainer's prior BLOCKLIST, minus its errand-specific framing; same
// six categories (rude, sexual, violent, death, drugs, religion).
const BLOCKLIST = [
  "middle_finger",
  "eggplant",
  "peach",
  "sweat_drops",
  "tongue",
  "kiss",
  "couplekiss",
  "man-kiss-man",
  "woman-kiss-man",
  "woman-kiss-woman",
  "biting_lip",
  "hole",
  "breast-feeding",
  "hankey",
  "face_vomiting",
  "drop_of_blood",
  "hocho",
  "dagger_knife",
  "gun",
  "bomb",
  "crossed_swords",
  "bow_and_arrow",
  "axe",
  "facepunch",
  "skull",
  "skull_and_crossbones",
  "coffin",
  "funeral_urn",
  "headstone",
  "rage",
  "anger",
  "face_with_symbols_on_mouth",
  "imp",
  "smiling_imp",
  "smoking",
  "syringe",
  "pill",
  "radioactive_sign",
  "biohazard_sign",
  "latin_cross",
  "orthodox_cross",
  "star_of_david",
  "star_and_crescent",
  "om_symbol",
  "menorah_with_nine_branches",
  "wheel_of_dharma",
  "khanda",
  "yin_yang",
  "place_of_worship",
  "kaaba",
  "mosque",
  "synagogue",
  "church",
  "hindu_temple",
  "shinto_shrine",
  "prayer_beads",
];

// Fixed status tables, one per surface (null = no reaction for that state).
const SLACK_STATUS = {
  queued: "inbox_tray",
  running: "runner",
  waiting_on_you: "raised_hand",
  waiting_on_others: "hourglass_flowing_sand",
  blocked: "octagonal_sign",
  stopped: "black_square_for_stop",
  failed: "warning",
  done: "checkered_flag",
};
const TELEGRAM_STATUS = {
  queued: null,
  running: "eyes",
  waiting_on_you: "thinking_face",
  waiting_on_others: "handshake",
  blocked: null,
  stopped: "snowman",
  failed: "broken_heart",
  done: "tada",
};
// The coding-agent terminal title, status line and reply prefix (src/hook/status.ts reads
// data/surfaces/terminal.json): names are ordinary iamcal shortcodes.
const TERMINAL_STATUS = {
  queued: "hourglass_flowing_sand",
  running: "gear",
  waiting_on_you: "raised_hand",
  waiting_on_others: "hourglass",
  blocked: "construction",
  stopped: "octagonal_sign",
  failed: "x",
  done: "checkered_flag",
};
const GITHUB_STATUS = {
  queued: null,
  running: "eyes",
  waiting_on_you: null,
  waiting_on_others: null,
  blocked: null,
  stopped: null,
  failed: "confused",
  done: "rocket",
};
const IMESSAGE_STATUS = {
  queued: null,
  running: "like",
  waiting_on_you: "question",
  waiting_on_others: null,
  blocked: "emphasize",
  stopped: null,
  failed: "dislike",
  done: "love",
};

// Names that reach a glyph lookup although they are not iamcal shortcodes
// (GitHub reaction contents and Apple tapback types).
const EXTRA_GLYPHS = {
  "+1": "\u{1F44D}",
  "-1": "\u{1F44E}",
  laugh: "\u{1F604}",
  confused: "\u{1F615}",
  heart: "❤️",
  hooray: "\u{1F389}",
  rocket: "\u{1F680}",
  eyes: "\u{1F440}",
  love: "❤️",
  like: "\u{1F44D}",
  dislike: "\u{1F44E}",
  emphasize: "‼️",
  question: "❓",
};

// The maintainer's prior RESERVED + STATUS_LOOKALIKES, plus thumbs up/down, clap,
// raised_hands, the plain cross mark and the full colour-circle/square set —
// surfaces (Slack, GitHub) use some of these as fixed status/outcome reactions,
// so a fun pick must never also offer them.
const LOOKALIKES = [
  // checkmarks
  "white_check_mark",
  "heavy_check_mark",
  "ballot_box_with_check",
  // thumbs up/down (GitHub's +1/-1)
  "+1",
  "-1",
  // clapping
  "clap",
  // raised hands
  "raised_hand",
  "raised_hands",
  // crosses / x
  "x",
  "heavy_multiplication_x",
  "negative_squared_cross_mark",
  // warning / stop / no-entry
  "warning",
  "octagonal_sign",
  "black_square_for_stop",
  "no_entry",
  "no_entry_sign",
  // play/pause controls
  "double_vertical_bar",
  "black_right_pointing_triangle_with_double_vertical_bar",
  "arrow_forward",
  // question / exclamation marks
  "exclamation",
  "grey_exclamation",
  "question",
  "grey_question",
  "bangbang",
  "interrobang",
  // hourglasses / timers
  "hourglass_flowing_sand",
  "hourglass",
  "stopwatch",
  "alarm_clock",
  // inbox tray
  "inbox_tray",
  // coloured circles
  "red_circle",
  "large_blue_circle",
  "large_orange_circle",
  "large_yellow_circle",
  "large_green_circle",
  "large_purple_circle",
  "large_brown_circle",
  "black_circle",
  "white_circle",
  "radio_button",
  // coloured squares
  "large_red_square",
  "large_blue_square",
  "large_orange_square",
  "large_yellow_square",
  "large_green_square",
  "large_purple_square",
  "large_brown_square",
  "black_large_square",
  "white_large_square",
  "black_medium_square",
  "white_medium_square",
  "black_medium_small_square",
  "white_medium_small_square",
  "black_small_square",
  "white_small_square",
  // retry / in-progress arrows
  "recycle",
  "arrows_counterclockwise",
  "repeat",
];

/** Every name here must resolve to a real Emojibase shortcode; exits non-zero otherwise. */
function assertKnown(names, nameToHex, label) {
  const unknown = names.filter((n) => !nameToHex.has(n));
  if (unknown.length) {
    process.stderr.write(`unknown ${label} names (typo or dropped upstream): ${unknown.join(", ")}\n`);
    process.exit(1);
  }
}

// ---------------------------------------------------------------------------
// Smileys & Emotion carve-outs (contract §4)
// ---------------------------------------------------------------------------

const SMILEYS_EMOTION_GROUP = 0;
const FLAGS_GROUP = 9;
const COMPONENT_GROUP = 2;
const KEEP_FACE_HAND = new Set(["thinking_face", "shushing_face"]);
const KEEP_EMOTION = new Set(["speech_balloon", "thought_balloon", "100", "zzz", "boom"]);

// Symbols subgroups that are glyphs, markers or punctuation rather than a
// depicted action or object — a fun pick should read as something happening,
// never as a shape with no referent (e.g. small_red_triangle). "arrow" stays
// in, not excluded: an arrow depicts an action (downloading -> arrow_down,
// uploading -> arrow_up, sending -> arrow_right), it's just the direction
// that's the referent instead of a pose or object.
const EXCLUDED_SYMBOL_SUBGROUPS = new Set([
  "geometric",
  "av-symbol",
  "other-symbol",
  "alphanum",
  "keycap",
  "math",
  "punctuation",
  "currency",
  "warning",
]);

// twisted_rightwards_arrows (🔀) is av-symbol (a shuffle/transport-control
// glyph, otherwise excluded) but it's also the keywords decider's own read for
// version control (src/deciders/keywords.ts: git -> twisted_rightwards_arrows,
// "Slack's own read for version control"); carried through so the fun vocab
// can offer the same git emoji the kind table already relies on.
const KEEP_AV_SYMBOL = new Set(["twisted_rightwards_arrows"]);

function passesSubgroupFilter(name, group, subgroupSlug) {
  if (group === FLAGS_GROUP || group === COMPONENT_GROUP) return false;
  if (group === SMILEYS_EMOTION_GROUP) {
    if (subgroupSlug === "face-hand") return KEEP_FACE_HAND.has(name);
    if (subgroupSlug === "emotion") return KEEP_EMOTION.has(name);
    return false; // every other Smileys & Emotion subgroup (incl. heart) is excluded
  }
  if (subgroupSlug === "av-symbol") return KEEP_AV_SYMBOL.has(name);
  return !EXCLUDED_SYMBOL_SUBGROUPS.has(subgroupSlug);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const fetchDate = now();

  const emojibaseVersion = readJson("emojibase-data/package.json").version;
  const cdnBase = `https://cdn.jsdelivr.net/npm/emojibase-data@${emojibaseVersion}`;
  const entries = readJson("emojibase-data/en/data.json");
  const iamcal = readJson("emojibase-data/en/shortcodes/iamcal.json");
  const groupsMeta = readJson("emojibase-data/meta/groups.json");
  log(`read emojibase-data@${emojibaseVersion} (${entries.length} top-level entries)`);

  const latestEmojiVersion = Number.parseFloat(LATEST_EMOJI_VERSION);
  log(`emojibase marks version ${latestEmojiVersion} as the newest broadly-supported emoji version`);

  const { hexMap, emojiMap, nameOf } = buildEmojibaseIndex(entries, iamcal);
  // Every iamcal alias resolves (":+1:" and ":thumbsup:" both name 1F44D); vocab
  // names stay canonical (nameOf's v[0]) so the same emoji never appears twice.
  const nameToHex = new Map();
  for (const [hexcode, aliases] of Object.entries(iamcal)) {
    for (const alias of Array.isArray(aliases) ? aliases : [aliases]) nameToHex.set(alias, hexcode);
  }

  const emojiByHex = new Map();
  for (const e of entries) emojiByHex.set(e.hexcode, e.emoji);
  const glyphFor = (name) => {
    const hexcode = nameToHex.get(name);
    return hexcode ? (emojiByHex.get(hexcode) ?? null) : (EXTRA_GLYPHS[name] ?? null);
  };

  // Glyph twins: every alias that draws the same character as a status emoji of
  // a shipped surface (hand and raised_hand are both U+270B). They join the
  // look-alikes, so no fun pick offers a status emoji twice.
  // A surface's own status names stay: the status filter already keeps them out of
  // that surface's picks, and they stay offerable where they are not a status.
  // The terminal surface accepts any name, so it is not one of the reaction sets whose twins are kept out.
  const statusNames = new Set(
    [SLACK_STATUS, GITHUB_STATUS, IMESSAGE_STATUS, TELEGRAM_STATUS]
      .flatMap((t) => Object.values(t))
      .filter((n) => n != null),
  );
  const statusGlyphs = new Set(
    [...statusNames]
      .map((n) => glyphFor(n))
      .filter(Boolean)
      .map(stripVs16),
  );
  for (const name of [...nameToHex.keys()].sort()) {
    const g = glyphFor(name);
    if (g && statusGlyphs.has(stripVs16(g)) && !statusNames.has(name) && !LOOKALIKES.includes(name))
      LOOKALIKES.push(name);
  }

  // Every top-level entry, collapsed to its base (gender-neutral, non-skin-tone)
  // Emojibase shortcode and de-duplicated by name, in Emojibase dataset order.
  // No Unicode frequency ranking: that page's terms of use forbid republishing
  // and it is not a Unicode Data File (owner ruling 2026-10-11).
  const candidates = [];
  const seenNames = new Set();
  for (const e of entries) {
    const baseHex = resolveBaseHexcode(hexMap, e.hexcode);
    const info = hexMap.get(baseHex);
    const name = nameOf(baseHex);
    if (!info || !name || seenNames.has(name)) continue;
    seenNames.add(name);
    candidates.push({ order: info.order, name, group: info.group, subgroup: info.subgroup, tags: info.tags });
  }
  candidates.sort((a, b) => a.order - b.order);

  const lookalikeSet = new Set(LOOKALIKES);
  const blocklistSet = new Set(BLOCKLIST);
  const vocabEntries = candidates.filter(
    (c) =>
      passesSubgroupFilter(c.name, c.group, groupsMeta.subgroups[String(c.subgroup)]) &&
      !blocklistSet.has(c.name) &&
      !lookalikeSet.has(c.name),
  );

  const subgroups = {};
  const keywords = {};
  for (const c of vocabEntries) {
    subgroups[c.name] = groupsMeta.subgroups[String(c.subgroup)];
    keywords[c.name] = c.tags;
  }
  const names = vocabEntries.map((c) => c.name);
  log(`vocab: ${names.length} names`);

  // The maintainer's production picks, 2026-10-03..10 (read-only, for removed_maintainer_picks).
  // Only the maintainer has the source logs, so a rescan happens only when asked for by env var;
  // everyone else reproduces this file by reading the fixture already committed below.
  const picksLogDir = process.env[PRODUCTION_PICKS_DIR_ENV];
  let productionPicksSorted;
  let productionPicksCount;
  if (picksLogDir) {
    log(`${PRODUCTION_PICKS_DIR_ENV} set: scanning the maintainer's picker logs for picked outcomes`);
    const productionPicks = scanProductionPicks(picksLogDir, "2026-10-03", "2026-10-10");
    productionPicksSorted = Object.fromEntries(
      [...productionPicks.entries()].sort((a, b) => a[0].localeCompare(b[0])),
    );
    productionPicksCount = productionPicks.size;
    writeFileSync(
      join(DATA, "maintainer-picks.json"),
      `${JSON.stringify(
        {
          source: {
            description:
              "picked outcomes from the maintainer's production picker logs, 2026-10-03..2026-10-10",
            fetched: fetchDate,
          },
          count: productionPicksCount,
          picks: productionPicksSorted,
        },
        null,
        2,
      )}\n`,
    );
    log(`wrote data/maintainer-picks.json (${productionPicksCount} names)`);
  } else {
    log(`${PRODUCTION_PICKS_DIR_ENV} not set: reading the committed data/maintainer-picks.json fixture`);
    const fixture = JSON.parse(readFileSync(join(DATA, "maintainer-picks.json"), "utf8"));
    productionPicksSorted = fixture.picks;
    productionPicksCount = fixture.count;
  }

  const nameSet = new Set(names);
  const removedMaintainerPicks = Object.keys(productionPicksSorted)
    .filter((n) => !nameSet.has(n))
    .sort();
  log(
    `maintainer picks: ${productionPicksCount} distinct names, ${removedMaintainerPicks.length} not in vocab`,
  );

  assertKnown(BLOCKLIST, nameToHex, "blocklist");
  assertKnown(LOOKALIKES, nameToHex, "lookalikes");

  writeFileSync(
    join(DATA, "blocklist.json"),
    `${JSON.stringify(
      {
        source: {
          description:
            "Generalised from the maintainer's prior blocklist (rude, sexual, violent, death, drugs, religion)",
          fetched: fetchDate,
        },
        count: BLOCKLIST.length,
        names: [...BLOCKLIST].sort(),
      },
      null,
      2,
    )}\n`,
  );

  writeFileSync(
    join(DATA, "lookalikes.json"),
    `${JSON.stringify(
      {
        source: {
          description:
            "Generalised from the maintainer's prior blocklist's RESERVED and STATUS_LOOKALIKES, plus " +
            "thumbs up/down, clapping, raised_hands, the plain cross mark and the full coloured circle/square set, " +
            "and every alias that draws the same glyph as a status emoji of a shipped surface",
          fetched: fetchDate,
        },
        count: LOOKALIKES.length,
        names: [...LOOKALIKES].sort(),
      },
      null,
      2,
    )}\n`,
  );

  writeFileSync(
    join(DATA, "vocab.json"),
    `${JSON.stringify(
      {
        source: {
          emojibase_data: { url: `${cdnBase}/en/data.json`, version: emojibaseVersion, fetched: fetchDate },
          ordering:
            "Emojibase dataset order; skin-tone and man/woman variants collapsed to their gender-neutral base",
        },
        rows: [names],
        names,
        counts: { rows: [names.length], total: names.length },
        removed_maintainer_picks: removedMaintainerPicks,
      },
      null,
      2,
    )}\n`,
  );

  // Surfaces -----------------------------------------------------------------

  log("building Slack accepts list");
  const slackAccepts = [];
  for (const [name, hexcode] of nameToHex.entries()) {
    const info = hexMap.get(hexcode);
    if (info && info.version <= latestEmojiVersion) slackAccepts.push(name);
  }
  slackAccepts.sort();
  log(`slack accepts: ${slackAccepts.length} names`);

  assertKnown(Object.values(SLACK_STATUS), nameToHex, "slack status");

  const slackSurface = {
    name: "slack",
    source: {
      description:
        "Fixed status table (contract); accepts = iamcal shortcodes at or below the newest broadly-supported emoji version",
      fetched: fetchDate,
    },
    accepts: slackAccepts,
    status: SLACK_STATUS,
    fun: true,
    slots: 2,
  };
  writeFileSync(join(DATA, "surfaces", "slack.json"), `${JSON.stringify(slackSurface, null, 2)}\n`);

  const githubSurface = {
    name: "github",
    source: {
      description: "GitHub's fixed reaction set (REST API reaction content values)",
      fetched: fetchDate,
    },
    accepts: ["+1", "-1", "laugh", "confused", "heart", "hooray", "rocket", "eyes"],
    status: GITHUB_STATUS,
    fun: false,
    slots: 2,
  };
  writeFileSync(join(DATA, "surfaces", "github.json"), `${JSON.stringify(githubSurface, null, 2)}\n`);

  const imessageSurface = {
    name: "imessage",
    source: { description: "Apple's six tapback types", fetched: fetchDate },
    accepts: ["love", "like", "dislike", "laugh", "emphasize", "question"],
    status: IMESSAGE_STATUS,
    fun: false,
    slots: 1,
  };
  writeFileSync(join(DATA, "surfaces", "imessage.json"), `${JSON.stringify(imessageSurface, null, 2)}\n`);

  log("fetching Telegram Bot API docs for the ReactionTypeEmoji allowed list");
  const telegramHtml = await fetchText("https://core.telegram.org/bots/api");
  const telegramChars = parseTelegramReactions(telegramHtml);
  const telegramNames = telegramChars.map((ch) => {
    const hexcode = emojiMap.get(stripVs16(ch));
    const name = hexcode && nameOf(hexcode);
    if (!name) throw new Error(`Telegram reaction ${JSON.stringify(ch)} has no Emojibase shortcode`);
    return name;
  });
  log(`telegram accepts: ${telegramNames.length} names`);

  const telegramNameSet = new Set(telegramNames);
  const TELEGRAM_STATUSValues = Object.values(TELEGRAM_STATUS).filter((v) => v != null);
  const statusNotAllowed = TELEGRAM_STATUSValues.filter((v) => !telegramNameSet.has(v));
  if (statusNotAllowed.length)
    throw new Error(`telegram status names not on the allowed list: ${statusNotAllowed.join(", ")}`);

  const telegramSurface = {
    name: "telegram",
    source: {
      description: "ReactionTypeEmoji allowed list, verbatim",
      url: "https://core.telegram.org/bots/api",
      fetched: fetchDate,
    },
    accepts: telegramNames,
    status: TELEGRAM_STATUS,
    fun: false,
    slots: 1,
  };
  writeFileSync(join(DATA, "surfaces", "telegram.json"), `${JSON.stringify(telegramSurface, null, 2)}\n`);

  const terminalSurface = {
    name: "terminal",
    source: {
      description:
        "A coding agent's terminal title, status line and reply prefix; accepts any iamcal shortcode",
      fetched: fetchDate,
    },
    accepts: "any",
    status: TERMINAL_STATUS,
    fun: true,
    slots: 2,
  };
  writeFileSync(join(DATA, "surfaces", "terminal.json"), `${JSON.stringify(terminalSurface, null, 2)}\n`);

  // glyphs.json: name -> character, for every name used anywhere ------------

  const glyphs = {};
  // Names that reach a glyph lookup only through a hook: every glyph of data/kinds.json, read
  // from the file so a new kind is never missed. The terminal surface joins the status names below.
  const kindsFile = JSON.parse(readFileSync(join(DATA, "kinds.json"), "utf8"));
  const hookOnlyNames = Object.values(kindsFile.glyphs);
  const allSurfaceStatusNames = [
    slackSurface,
    githubSurface,
    imessageSurface,
    telegramSurface,
    terminalSurface,
  ].flatMap((s) => Object.values(s.status).filter((v) => v != null));
  const allVocabRelatedNames = new Set([
    ...names,
    ...BLOCKLIST,
    ...LOOKALIKES,
    ...slackAccepts,
    ...telegramNames,
    ...allSurfaceStatusNames,
    ...hookOnlyNames,
  ]);
  for (const name of allVocabRelatedNames) {
    const g = glyphFor(name);
    if (g) glyphs[name] = g;
  }
  // Names used only by surfaces whose canonical form isn't an iamcal shortcode.
  Object.assign(glyphs, EXTRA_GLYPHS);
  writeFileSync(
    join(DATA, "glyphs.json"),
    `${JSON.stringify({ count: Object.keys(glyphs).length, glyphs: Object.fromEntries(Object.entries(glyphs).sort()) }, null, 2)}\n`,
  );

  // keywords.json / subgroups.json: vocab names only -------------------------

  writeFileSync(
    join(DATA, "keywords.json"),
    `${JSON.stringify({ count: Object.keys(keywords).length, keywords: Object.fromEntries(Object.entries(keywords).sort()) }, null, 2)}\n`,
  );
  writeFileSync(
    join(DATA, "subgroups.json"),
    `${JSON.stringify({ count: Object.keys(subgroups).length, subgroups: Object.fromEntries(Object.entries(subgroups).sort()) }, null, 2)}\n`,
  );

  log("wrote data/vocab.json, blocklist.json, lookalikes.json");
  log("wrote data/surfaces/{slack,github,imessage,telegram,terminal}.json");
  log("wrote data/glyphs.json, keywords.json, subgroups.json");
}

main().catch((err) => {
  process.stderr.write(`${err.stack ?? err}\n`);
  process.exit(1);
});
