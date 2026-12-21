// LOCY — this app was made by Abalayla (Ammar)
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const localPath = path.join(root, 'build', 'store-identity.local.json')
const local = existsSync(localPath) ? JSON.parse(readFileSync(localPath, 'utf8')) : {}

const pick = (env, key, fallback) => process.env[env] || local[key] || fallback

const identityName = pick('LOCY_STORE_IDENTITY', 'identityName', 'LOCY.Store')
const publisher = pick('LOCY_STORE_PUBLISHER', 'publisher', 'CN=LOCY')
const publisherDisplayName = pick('LOCY_STORE_PUBLISHER_DISPLAY', 'publisherDisplayName', 'LOCY')
const applicationId = pick('LOCY_STORE_APPLICATION_ID', 'applicationId', 'App')

const isPlaceholder = identityName === 'LOCY.Store' || publisher === 'CN=LOCY'
if (isPlaceholder) {
  console.warn('\n[store] WARNING: building with placeholder identity, this .msix will be rejected by the Store.')
  console.warn('[store] Write the Partner Center values into build/store-identity.local.json and re-run.\n')
}

const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
const base = pkg.build || {}
const config = {
  ...base,
  appx: {
    ...(base.appx || {}),
    identityName,
    publisher,
    publisherDisplayName,
    applicationId,
    artifactName: 'locy-${version}.${ext}',
  },
}

const configPath = path.join(root, 'build', 'electron-builder.store.json')
writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8')

console.log(`[store] identityName=${identityName}`)
console.log(`[store] publisher=${publisher}`)
console.log('[store] no bundled model, the user picks what to download')

execFileSync(
  process.execPath,
  [path.join(root, 'node_modules', 'electron-builder', 'cli.js'), '--config', configPath, '--win', 'appx'],
  { cwd: root, stdio: 'inherit' },
)
