// The app's version (kept equal to package.json; a test checks) and where updates come from.

export const APP_VERSION = "0.4.1";
export const REPO = "AirJunior/spotify-mania";
export const REPO_URL = `https://github.com/${REPO}`;
export const CHANGELOG_URL = `${REPO_URL}/blob/main/CHANGELOG.md`;

/** −1, 0 or 1 comparing dotted versions ("0.10.0" > "0.9.3"; missing parts count as 0). */
export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/, "").split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = b.replace(/^v/, "").split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}
