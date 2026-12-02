// clean.js: stop every script and delete every Overmind file, on home and every server ns.scan reaches, so
// the next pull.js starts from nothing. pull.js and clean.js stay. Other files stay.
// Usage: run clean.js, then run pull.js, then run os-brain.js
// dark net servers are not in ns.scan, so scripts there keep running until the next install.

/** The folders that hold only our files. */
const OUR_FOLDERS = ["brain", "core", "data", "drone", "lobe", "plan", "state", "worker"];

/** Our files at the root of a server. Any root file whose name starts with "os-" is ours too. */
const OUR_ROOT_FILES = ["pull-manifest.txt", "dnet-stand.txt"];

/** @param {NS} ns */
export async function main(ns) {
  const hosts = allHosts(ns);
  let removed = 0;
  for (const host of hosts) {
    if (host === "home") {
      ns.killall(host, true);
    } else {
      ns.killall(host);
    }
    for (const file of ns.ls(host)) {
      if (isOurs(file) && ns.rm(file, host)) {
        removed++;
      }
    }
  }
  ns.tprint(`SUCCESS [clean] ${removed} files removed from ${hosts.length} servers. Next: run pull.js`);
}

/** Every server reachable from home. */
function allHosts(ns) {
  const seen = ["home"];
  for (let i = 0; i < seen.length; i++) {
    for (const next of ns.scan(seen[i])) {
      if (!seen.includes(next)) {
        seen.push(next);
      }
    }
  }
  return seen;
}

/** True for a file Overmind made or pulled. */
export function isOurs(file) {
  let path = String(file);
  if (path.startsWith("/")) {
    path = path.slice(1);
  }
  const parts = path.split("/");
  if (parts.length > 1) {
    return OUR_FOLDERS.includes(parts[0]);
  }
  if (path.startsWith("os-")) {
    return true;
  }
  return OUR_ROOT_FILES.includes(path);
}
