import fs from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { PNG } from 'pngjs'

export async function initialize(path, bytes) {
  // Same filesystem as the destination, with a private directory per writer.
  const dir = await fs.mkdtemp(join(dirname(path), '.docshutter-init-'))
  const staged = join(dir, 'capture.png')
  try {
    await fs.writeFile(staged, bytes, { flag: 'wx', flush: true })
    const saved = await fs.readFile(staged)
    if (!saved.equals(bytes)) throw Error('Incomplete staged PNG for ' + path)
    PNG.sync.read(saved)
    // A hard link publishes the complete file in one step and never replaces a winner.
    await fs.link(staged, path).catch(error => {
      if (!['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EPERM', 'EACCES'].includes(error.code)) throw error
      throw Error('Cannot create a hard link for ' + path + ' (' + error.code + '). ' +
        'Check permissions or move the checkout to a writable local filesystem that supports hard links, ' +
        'then retry --init.', { cause: error })
    })
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}
