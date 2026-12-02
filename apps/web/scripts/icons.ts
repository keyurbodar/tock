import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { iconNames, sprite as spriteSource, typesSource } from "./sprite"

/**
 * Writes the icon types the app imports (src/components/ui/icons.gen.ts, generated, not committed) and checks that every
 * <Icon name="..."> in src has a symbol in the sprite. Run by `bun run icons`, which `dev`, `build` and `check` call.
 */
const root = join(import.meta.dirname, "..")

function sources(directory: string, out: string[] = []): string[] {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) sources(path, out)
    else if (entry.name.endsWith(".tsx")) out.push(path)
  }
  return out
}

const drawn = new Set([...iconNames.line, ...iconNames.duet, ...iconNames.fill.map((name) => `${name}:fill`)])
const missing = new Set<string>()
for (const file of sources(join(root, "src")))
  for (const [, name] of readFileSync(file, "utf8").matchAll(/<Icon\b[^>]*?\bname="([^"]+)"/g)) if (!drawn.has(name!)) missing.add(`${name} (${file.slice(root.length + 1)})`)

writeFileSync(join(root, "src/components/ui/icons.gen.ts"), typesSource)
console.log(`icons: ${iconNames.line.length} line, ${iconNames.duet.length} duet, ${iconNames.fill.length} fill; sprite ${spriteSource.length} bytes`)
if (missing.size) {
  console.error(`icons: no symbol for ${[...missing].join(", ")}; add the shape to icons/tock.json`)
  process.exit(1)
}
