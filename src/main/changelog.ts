import source from "../../CHANGELOG.md?raw";

export type Release = { version: string; sections: { title: string; changes: string[] }[] };

/** The change log, newest first. It is part of the app, so it can be read without internet. */
export const releases: Release[] = source
  .replaceAll("\r\n", "\n")
  .split(/^## /m)
  .slice(1)
  .map((release) => {
    const [heading, ...sections] = release.split(/^### /m);
    return { version: heading.trim(), sections: sections.map(readSection) };
  });

function readSection(section: string) {
  const [title, ...changes] = section.split(/^- /m);
  // A change can go on over several lines.
  return { title: title.trim(), changes: changes.map((change) => change.trim().replace(/\s*\n\s*/g, " ")) };
}

/** The releases after version `from`. */
export function releasesSince(from: string) {
  return releases.filter(({ version }) => version.localeCompare(from, "en", { numeric: true }) > 0);
}
