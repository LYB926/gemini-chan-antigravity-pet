import https from 'node:https';
import { readJson, unifiedConfigPath, updateCachePath, withFileLock, writeJson } from '../../scripts/runtime-paths.mjs';

const repository = 'OrangeOrcaDraws/gemini-chan-antigravity-pet';
const latestReleaseUrl = 'https://api.github.com/repos/' + repository + '/releases/latest';
const releasePage = 'https://github.com/' + repository + '/releases/tag/';
const manifest = new URL('../../plugin.json', import.meta.url);
export const updateCacheMs = 24 * 60 * 60_000;

const semver = /^v?(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const numeric = /^[0-9]+$/;

function parseVersion(value) {
  const match = typeof value === 'string' && semver.exec(value);
  if (!match || match[0] !== value) return;
  const prerelease = match[4]?.split('.') ?? [];
  if (prerelease.some(part => numeric.test(part) && part.length > 1 && part.startsWith('0'))) return;
  return { core: match.slice(1, 4).map(BigInt), prerelease, normalized: value.replace(/^v/, '') };
}

function compare(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) return null;
  for (const [index, part] of a.core.entries()) {
    const order = compare(part, b.core[index]);
    if (order) return order;
  }
  if (!a.prerelease.length || !b.prerelease.length) {
    return compare(!a.prerelease.length, !b.prerelease.length);
  }
  for (const [index, part] of a.prerelease.entries()) {
    const other = b.prerelease[index];
    if (other === undefined) return 1;
    if (part === other) continue;
    const aNumeric = numeric.test(part);
    const bNumeric = numeric.test(other);
    if (aNumeric && bNumeric) return compare(BigInt(part), BigInt(other));
    if (aNumeric !== bNumeric) return aNumeric ? -1 : 1;
    return compare(part, other);
  }
  return compare(a.prerelease.length, b.prerelease.length);
}

function validReleaseUrl(url, version) {
  return ['v' + version, version].some(tag =>
    url === releasePage + tag || url === releasePage + tag.replaceAll('+', '%2B'));
}

async function fetchLatestRelease() {
  const response = await new Promise((resolve, reject) => {
    https.get(latestReleaseUrl, {
      agent: false,
      signal: AbortSignal.timeout(5000),
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Gemini-chan-update-check' }
    }, resolve).once('error', reject);
  });
  if (response.statusCode !== 200) {
    response.destroy();
    throw new Error('Release request failed');
  }
  response.setEncoding('utf8');
  let body = '';
  for await (const chunk of response) {
    body += chunk;
    if (body.length > 1024 * 1024) throw new Error('Release response too large');
  }
  return JSON.parse(body);
}

export function createUpdateChecker({
  cachePath = updateCachePath,
  readConfig = () => readJson(unifiedConfigPath),
  currentVersion = readJson(manifest)?.version,
  fetchRelease = fetchLatestRelease,
  now = Date.now
} = {}) {
  const installed = parseVersion(currentVersion);
  const command = process.platform === 'win32'
    ? 'git pull; if ($LASTEXITCODE -eq 0) { powershell -NoProfile -ExecutionPolicy Bypass -File .\\scripts\\install.ps1 }'
    : 'agy plugin install https://github.com/' + repository;
  let pending;

  function readCache() {
    const data = readJson(cachePath);
    const latest = parseVersion(data?.latestVersion);
    const valid = latest && !latest.prerelease.length && validReleaseUrl(data.releaseUrl, latest.normalized);
    return {
      checkedAt: Number.isFinite(data?.checkedAt) ? data.checkedAt : null,
      latestVersion: valid ? latest.normalized : null,
      releaseUrl: valid ? data.releaseUrl : null,
      dismissedVersion: parseVersion(data?.dismissedVersion)?.normalized ?? null
    };
  }

  function available(enabled) {
    if (!enabled || !installed) return null;
    const { latestVersion, releaseUrl, dismissedVersion } = readCache();
    if (compareVersions(latestVersion, currentVersion) !== 1 ||
        (dismissedVersion && compareVersions(latestVersion, dismissedVersion) <= 0)) return null;
    return { version: latestVersion, releaseUrl, command };
  }

  async function check(force = false) {
    if (!installed) return { status: 'failed' };
    if (!force && readConfig()?.checkUpdates === false) return { status: 'skipped' };
    if (pending) return pending;
    try {
      const checkedAt = now();
      const reserved = withFileLock(cachePath, () => {
        const cache = readCache();
        const age = checkedAt - cache.checkedAt;
        if (!force && cache.checkedAt !== null && age >= 0 && age < updateCacheMs) return false;
        // Reserve the daily check before starting I/O so other panes share it.
        writeJson(cachePath, { ...cache, checkedAt });
        return true;
      });
      if (!reserved) return { status: force ? 'failed' : 'skipped' };
      pending = (async () => {
        const release = await fetchRelease();
        const latest = parseVersion(release?.tag_name);
        if (release?.draft === true || release?.prerelease === true || latest?.prerelease.length) {
          const { latestVersion } = readCache();
          return compareVersions(latestVersion, currentVersion) === 1
            ? { status: 'available', version: latestVersion } : { status: 'latest' };
        }
        if (!latest || !validReleaseUrl(release.html_url, latest.normalized)) return { status: 'failed' };
        const latestVersion = latest.normalized;
        const saved = withFileLock(cachePath, () => {
          const cache = readCache();
          if (cache.checkedAt === checkedAt) writeJson(cachePath, { ...cache, latestVersion, releaseUrl: release.html_url });
          return true;
        });
        if (!saved) return { status: 'failed' };
        return compareVersions(latestVersion, currentVersion) === 1
          ? { status: 'available', version: latestVersion } : { status: 'latest' };
      })().catch(() => ({ status: 'failed' }));
      return await pending;
    } catch {
      return { status: 'failed' };
    } finally {
      pending = undefined;
    }
  }

  function dismiss(version) {
    try {
      return withFileLock(cachePath, () => {
        const cache = readCache();
        if (version !== cache.latestVersion || compareVersions(version, currentVersion) !== 1) return true;
        if (!cache.dismissedVersion || compareVersions(version, cache.dismissedVersion) === 1) {
          writeJson(cachePath, { ...cache, dismissedVersion: version });
        }
        return true;
      });
    } catch {
      return false;
    }
  }

  return { available, check, dismiss };
}
