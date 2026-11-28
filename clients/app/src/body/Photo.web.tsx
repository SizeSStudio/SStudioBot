// No camera on web / desktop: pick a file instead.
export function Photo(_: { onShot: (s: unknown) => void }) { return null }
