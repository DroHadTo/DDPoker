import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

test('Release manifest contains source and approved assets only', (t) => {
  let files
  try {
    files = execFileSync('git', ['ls-files', '-z'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .split('\0')
      .filter(Boolean)
  } catch {
    return t.skip('Source archive outside Git')
  }
  assert.ok(files.length > 15)
  const allowed =
    /^(?:\.gitignore|[A-Za-z0-9_-]+\.(?:md|js|txt)|Start DDPoker\.cmd|package\.json|test\/(?:support\.js|[\w-]+\.test\.js)|public\/(?:app\.js|equity\.js|call\.js|icons\.js|index\.html|style\.css|art\/(?:ddpoker\.jpeg|poker\.png|salon\.webp|lounge\.png|gary\.gif)))$/
  for (const file of files) {
    assert.match(file, allowed)
    const data = readFileSync(file)
    if (file.startsWith('public/art/')) {
      const prefix = data.subarray(0, 4)
      const signature = file.endsWith('.gif')
        ? '47494638'
        : file.endsWith('.jpeg')
          ? 'ffd8ffe0'
          : file.endsWith('.webp')
            ? '52494646'
            : '89504e47'
      if (file.endsWith('.webp')) assert.equal(data.toString('ascii', 8, 12), 'WEBP')
      assert.equal(prefix.toString('hex'), signature)
      assert.ok(createHash('sha256').update(data).digest('hex').length === 64)
      continue
    }
    const content = data.toString()
    assert.doesNotMatch(
      content,
      /(?:gh[pousr]_[\w]{30,}|github_pat_[\w]{30,}|AKIA[A-Z0-9]{16}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|[a-zA-Z]:[\\/]Users[\\/]|Bearer [A-Za-z0-9_-]{24,}|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.(?:com|net|org)\b)/,
      file,
    )
  }
})
