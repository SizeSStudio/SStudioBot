// A frozen chart is a directory (self/charts/<lens>/<version>) and the page route answers files only, so the chart page
// links to each file under it (P5 #30). Plain TS (tests).

/** the files of the chart at `dir`, its README first, from GET /api/v1/self/pages */
export function chartPages<P extends { path: string }>(pages: P[], dir: string): P[] {
  const readme = `${dir}/README.md`;
  return pages.filter((p) => p.path.startsWith(`${dir}/`))
    .sort((a, b) => Number(b.path === readme) - Number(a.path === readme) || a.path.localeCompare(b.path));
}
