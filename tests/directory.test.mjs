// The directory edition may hold only text and images: no scripts, hooks or servers. Unverified publishers are refused otherwise.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const root = join(import.meta.dirname, '..', 'directory', 'pharase-crew')
const read = (f) => readFileSync(join(root, f), 'utf8')

test('directory edition: allowed files only', () => {
  const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => f.name).sort()
  assert.deepEqual(files, ['LICENSE', 'PRIVACY.md', 'README.md', 'SKILL.md', 'icon.png', 'plugin.json'])
  const manifest = JSON.parse(read('.claude-plugin/plugin.json'))
  for (const key of ['hooks', 'mcpServers', 'types', 'lspServers']) assert.ok(!(key in manifest), key)
})

test('directory edition: the skill reads every setting, and no other', () => {
  const used = [...read('skills/team/SKILL.md').matchAll(/\$\{user_config\.(\w+)\}/g)].map((m) => m[1])
  assert.deepEqual(used.sort(), Object.keys(JSON.parse(read('.claude-plugin/plugin.json')).userConfig).sort())
})
