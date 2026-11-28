// pull.js: pull every game script from the public GitHub repo onto home. 1.60 GB (wget,
// read, write, flags, tprint are free). Usage: run pull.js [--branch v3] [--repo owner/name]
// New save: wget https://raw.githubusercontent.com/kedearian/Overmind-Bitburner-Public/main/scripts/pull.js pull.js
// The repo tree is the file list: /branches/<b> -> commit, /git/trees/<commit>?recursive=1
// -> paths, raw files at that commit (commit URLs never cache stale; one snapshot).
// The repo must be public (wget sends no token); 60 API calls an hour, a pull makes two.
// Out of API calls (or no answer): scripts/pull-manifest.txt lists the files and comes from
// raw at the branch name, zero API calls (raw may serve a copy up to ~5 min old).
// wget calls go one at a time (the game refuses two Netscript calls at once).
// Writes the deploy stamp {v, at, files, commit, by} only after every file arrived, so a
// running os-brain.js restarts on a whole tree, never half of one.

const REPO = "kedearian/Overmind-Bitburner-Public";
const BRANCH = "main";

/** The repo folder that maps to the root of `home`. */
const SOURCE_DIR = "scripts/";

/** The game stores only these types, and ns.wget refuses any other target. */
const EXTENSIONS = [".js", ".jsx", ".ts", ".tsx", ".txt", ".json", ".css"];

/** The two API answers land here. state/ holds runtime files and is never deployed. */
const BRANCH_FILE = "/state/os-pull-branch.txt";
const TREE_FILE = "/state/os-pull-tree.txt";

/** The no-API file list: repo path, and where its copy lands. tools/test-pull-manifest.mjs keeps it true. */
const MANIFEST = "pull-manifest.txt";
const MANIFEST_FILE = "/state/os-pull-manifest.txt";

/** The deploy stamp os-brain.js watches (DEPLOY_FILE in brain/lifecycle.js). Not imported, so a
 * new save needs only this one file. */
const DEPLOY_FILE = "/state/os-deploy.txt";

/** A file that fails gets this many more attempts before the pull reports it. */
const RETRIES = 2;

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  ns.enableLog("wget");

  const options = ns.flags([
    ["repo", REPO],
    ["branch", BRANCH],
  ]);
  const repo = String(options.repo).trim();
  const branch = String(options.branch).trim();
  const api = `https://api.github.com/repos/${repo}`;

  // the API path pins one commit; with no API answer the manifest path reads the branch name
  let source = await apiTree(ns, api, branch);
  if (!source) {
    ns.tprint(`WARN [drone:pull] no API answer for ${repo} ${branch}: trying ${SOURCE_DIR}${MANIFEST} (no API calls).`);
    source = await manifestTree(ns, repo, branch);
  }
  if (!source) {
    ns.tprint(`ERROR [drone:pull] no file list for branch "${branch}" of ${repo}, from the API or the manifest.`);
    explain(ns);
    return;
  }
  const { ref, commit, paths } = source;
  if (paths.length === 0) {
    ns.tprint(`ERROR [drone:pull] ${ref} of ${repo} has no file under ${SOURCE_DIR}`);
    return;
  }

  ns.tprint(`[drone:pull] THE SWARM GATHERS :: ${paths.length} files from ${repo} ${branch} at ${ref.slice(0, 7)}`);

  const rawUrl = `https://raw.githubusercontent.com/${repo}/${ref}/`;
  let failed = paths;
  // Never name this counter `attempt`: the RAM analyzer reads that bare word as
  // ns.codingcontract.attempt and bills 10 GB.
  for (let pass = 0; pass <= RETRIES && failed.length > 0; pass++) {
    const stillFailed = [];
    for (const path of failed) {
      // A leading slash makes the target absolute, so it lands in the same place whatever
      // folder this runs from.
      const target = "/" + path.slice(SOURCE_DIR.length);
      const ok = await ns.wget(rawUrl + encodeURI(path), target, "home");
      if (!ok) {
        stillFailed.push(path);
      }
    }
    failed = stillFailed;
  }

  if (failed.length > 0) {
    ns.tprint(`ERROR [drone:pull] ${failed.length} of ${paths.length} files did not arrive:`);
    for (const path of failed) {
      ns.tprint(`  ${path}`);
    }
    ns.tprint("The log of this script gives the HTTP code for each one. Run pull.js again to retry.");
    return;
  }
  // The same stamp the deploy tool writes after a push. A running os-brain.js sees it
  // move and restarts on the new files, and every long-running script retires, so a pull
  // needs no kill. Written only after every file arrived, so nothing loads half a tree.
  const files = paths.map((path) => path.slice(SOURCE_DIR.length));
  const stamp = {
    v: 1,
    at: Date.now(),
    files,
    commit,
    by: "pull",
  };
  ns.write(DEPLOY_FILE, JSON.stringify(stamp), "w");
  ns.tprint(`SUCCESS [drone:pull] ${paths.length} files are on home. A running os-brain.js restarts on them; otherwise: run os-brain.js`);
}

/**
 * The API path: branch -> commit, then the recursive tree. Two API calls.
 * @returns {Promise<{ref: string, commit: string, paths: string[]} | null>}
 */
async function apiTree(ns, api, branch) {
  const head = await fetchJson(ns, `${api}/branches/${encodeURIComponent(branch)}`, BRANCH_FILE);
  let commit;
  if (head !== null && head !== undefined && head.commit !== null && head.commit !== undefined) {
    commit = head.commit.sha;
  }
  if (!commit) {
    return null;
  }
  const listing = await fetchJson(ns, `${api}/git/trees/${commit}?recursive=1`, TREE_FILE);
  if (listing === null || listing === undefined || !Array.isArray(listing.tree)) {
    return null;
  }
  if (listing.truncated) {
    ns.tprint("WARN [drone:pull] GitHub cut the file list short, so some files are missing from this pull.");
  }
  // the files under SOURCE_DIR with a type the game stores
  const sourceEntries = listing.tree.filter((entry) => entry.type === "blob" && entry.path.startsWith(SOURCE_DIR));
  const sourcePaths = sourceEntries.map((entry) => entry.path);
  const paths = sourcePaths.filter((path) => hasKnownExtension(path));
  return { ref: commit, commit, paths };
}

/**
 * The no-API path: the manifest from raw at the branch name, one home path a line. No commit is known, so the
 * stamp names none.
 * @returns {Promise<{ref: string, paths: string[]} | null>}
 */
async function manifestTree(ns, repo, branch) {
  const manifestUrl = `https://raw.githubusercontent.com/${repo}/${encodeURIComponent(branch)}/${SOURCE_DIR}${MANIFEST}`;
  const ok = await ns.wget(manifestUrl, MANIFEST_FILE);
  if (!ok) {
    return null;
  }
  const homePaths = manifestPaths(ns.read(MANIFEST_FILE));
  const paths = homePaths.map((path) => SOURCE_DIR + path);
  if (paths.length) {
    return { ref: branch, paths };
  }
  return null;
}

/** True when the path ends in one of the types the game stores. */
function hasKnownExtension(path) {
  return EXTENSIONS.some((extension) => path.endsWith(extension));
}

/** Manifest text -> home paths: one a line, blanks and # comments skipped, known types only. */
export function manifestPaths(text) {
  let allText = "";
  if (text) {
    allText = String(text);
  }
  const lines = allText.split(/\r?\n/);
  const trimmed = lines.map((line) => line.trim());
  return trimmed.filter(isManifestEntry);
}

/** A manifest line that names a file: not blank, not a # comment, a known type. */
function isManifestEntry(line) {
  if (!line) {
    return false;
  }
  if (line.startsWith("#")) {
    return false;
  }
  return hasKnownExtension(line);
}

/**
 * Download one API answer to a file and parse it. ns.wget only writes files, so the file is
 * how the answer gets back into the script.
 * @param {NS} ns
 * @param {string} url
 * @param {string} file
 * @returns {Promise<any>} The parsed answer, or null when the download or the parse failed.
 */
async function fetchJson(ns, url, file) {
  // No host: the answer lands on this script's host, where ns.read finds it.
  const ok = await ns.wget(url, file);
  if (!ok) {
    return null;
  }
  try {
    return JSON.parse(ns.read(file));
  } catch {
    return null;
  }
}

/**
 * Say what usually stops the first request, since ns.wget returns only `false`.
 * @param {NS} ns
 */
function explain(ns) {
  ns.tprint("The usual causes, most likely first:");
  ns.tprint("  1. The repository is private. ns.wget cannot send a token, so it must be public.");
  ns.tprint("  2. The branch or repository name is wrong. See --branch and --repo.");
  ns.tprint("  3. GitHub allows 60 API calls an hour with no token. HTTP 403 means wait an hour.");
  ns.tprint("  4. There is no network.");
  ns.tprint("The log of this script gives the HTTP code.");
}
