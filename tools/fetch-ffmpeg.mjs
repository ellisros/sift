// Puts the LGPL Windows build of ffmpeg in vendor/ffmpeg for packaging. Development uses the one on PATH.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const BASE = 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/'
const NAME = 'ffmpeg-n8.1-latest-win64-lgpl-shared-8.1'
const get = async (file) => {
  const r = await fetch(BASE + file)
  if (!r.ok) throw new Error(`${file}: ${r.status}`)
  return Buffer.from(await r.arrayBuffer())
}

const [zip, sums] = await Promise.all([get(NAME + '.zip'), get('checksums.sha256')])
const hash = createHash('sha256').update(zip).digest('hex')
if (!sums.toString().includes(`${hash}  ${NAME}.zip`)) throw new Error('ffmpeg does not match its published checksum')

const out = join(import.meta.dirname, '../vendor/ffmpeg')
const tmp = await mkdtemp(join(tmpdir(), 'ffmpeg-'))
try {
  await writeFile(join(tmp, 'f.zip'), zip)
  // Windows' own tar reads zip files; elsewhere unzip does
  if (process.platform === 'win32') execFileSync('tar', ['-xf', 'f.zip'], { cwd: tmp })
  else execFileSync('unzip', ['-q', 'f.zip'], { cwd: tmp })
  await rm(out, { recursive: true, force: true })
  await mkdir(out, { recursive: true })
  for (const file of await readdir(join(tmp, NAME, 'bin'))) {
    if (file === 'ffmpeg.exe' || file.endsWith('.dll')) await cp(join(tmp, NAME, 'bin', file), join(out, file))
  }
  await cp(join(tmp, NAME, 'LICENSE.txt'), join(out, 'LICENSE.txt'))
} finally {
  await rm(tmp, { recursive: true })
}
console.log('vendor/ffmpeg:', (await readdir(out)).join(', '))
