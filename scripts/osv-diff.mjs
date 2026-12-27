// Compare two osv-scanner JSON reports and fail on a hole the head adds.
//
// A hole is a vulnerability id in a package. One the base already has does not
// count, so a hole already on main never blocks a pull request. A report that
// is missing or is not a scan result fails: a crashed scan must not read as a
// pass.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The set of "package#id" keys a parsed osv-scanner report holds. */
export function holes(report) {
  if (!report || !Array.isArray(report.results)) {
    throw new Error("not an osv-scanner report: no results list");
  }
  const keys = new Set();
  for (const result of report.results) {
    for (const entry of result.packages ?? []) {
      for (const vuln of entry.vulnerabilities ?? []) {
        keys.add(`${entry.package?.name}#${vuln.id}`);
      }
    }
  }
  return keys;
}

/** The holes in head that base does not have, sorted. */
export function addedHoles(base, head) {
  const before = holes(base);
  return [...holes(head)].filter((key) => !before.has(key)).sort();
}

function read(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [basePath, headPath] = process.argv.slice(2);
  try {
    const added = addedHoles(read(basePath), read(headPath));
    if (added.length > 0) {
      console.error(`This pull request adds ${added.length} known security hole(s):`);
      for (const key of added) console.error(`  ${key.replace("#", "  ")}`);
      process.exit(1);
    }
    console.log("No security hole added by this pull request.");
  } catch (error) {
    console.error(`osv-scanner report unreadable: ${error.message}`);
    process.exit(2);
  }
}
