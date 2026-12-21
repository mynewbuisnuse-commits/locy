// LOCY — this app was made by Abalayla (Ammar)
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = process.cwd()
const assets = path.join(root, 'android', 'app', 'src', 'main', 'assets')
const [command, ...rest] = process.argv.slice(2)

function copyWeb() {
  const dist = path.join(root, 'dist')
  if (!existsSync(dist)) {
    console.error('dist/ is missing. Run "npm run build" first.')
    process.exit(1)
  }
  const withModels = process.argv.includes('--with-models')
  const www = path.join(assets, 'www')
  for (const stale of [
    www,
    path.join(assets, 'models'),
    path.join(assets, 'tesseract'),
    path.join(www, 'tesseract'),
    path.join(www, 'models'),
  ]) {
    rmSync(stale, { recursive: true, force: true })
  }
  mkdirSync(www, { recursive: true })
  cpSync(dist, www, { recursive: true })
  if (withModels) {
    const bundled = path.join(root, 'bundled-models')
    const models = path.join(assets, 'models')
    mkdirSync(models, { recursive: true })
    for (const name of readdirSync(bundled).filter((entry) => entry.toLowerCase().endsWith('.gguf'))) {
      cpSync(path.join(bundled, name), path.join(models, name))
    }
    console.log(`Bundled models into ${path.relative(root, models)}`)
  }
  console.log(`Copied the web build into ${path.relative(root, www)}`)
}

function findJdk() {
  const env = process.env.JAVA_HOME
  if (env && existsSync(path.join(env, 'bin', process.platform === 'win32' ? 'java.exe' : 'java'))) return env
  const dir = path.join(os.homedir(), 'android-tools', 'jdk')
  if (!existsSync(dir)) return null
  const found = readdirSync(dir).find((name) => name.startsWith('jdk-17'))
  return found ? path.join(dir, found) : null
}

function buildApk(task = 'assembleDebug') {
  const javaHome = findJdk()
  if (!javaHome) {
    console.error('JDK 17 not found. Set JAVA_HOME and try again.')
    process.exit(1)
  }
  const fallbackSdk = path.join(os.homedir(), 'android-tools', 'sdk')
  const sdkHome = process.env.ANDROID_HOME || (existsSync(fallbackSdk) ? fallbackSdk : null)
  if (!sdkHome) {
    console.error('Android SDK not found. Set ANDROID_HOME and try again.')
    process.exit(1)
  }
  const result = spawnSync(process.platform === 'win32' ? 'gradlew.bat' : './gradlew', [task, '--no-daemon'], {
    cwd: path.join(root, 'android'),
    stdio: 'inherit',
    env: { ...process.env, JAVA_HOME: javaHome, ANDROID_HOME: sdkHome, ANDROID_SDK_ROOT: sdkHome },
    shell: process.platform === 'win32',
  })
  process.exit(result.status ?? 1)
}

if (command === 'web') copyWeb()
else if (command === 'apk') buildApk(rest[0])
else {
  console.error('Usage: node scripts/android.mjs web | apk [task]')
  process.exit(1)
}
