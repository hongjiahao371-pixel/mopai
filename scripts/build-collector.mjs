import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import JSZip from 'jszip'

const root = path.resolve('collector')
const outDir = path.resolve('public')
const outFile = path.join(outDir, 'mopai-collector.zip')
const zip = new JSZip()

async function addDirectory(dir, prefix = '') {
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    const source = path.join(dir, entry.name)
    const target = path.posix.join(prefix, entry.name)
    if (entry.isDirectory()) await addDirectory(source, target)
    else zip.file(target, await readFile(source))
  }
}

await addDirectory(root)
await mkdir(outDir, { recursive: true })
await writeFile(outFile, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))
console.log(`[collector] built ${path.relative(process.cwd(), outFile)}`)
