// LOCY — this app was made by Abalayla (Ammar)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const states = new Map();
const notes = [];

function ensure(name) {
  if (!states.has(name)) states.set(name, { fail: 0, warn: 0, items: [], warns: [] });
  return states.get(name);
}

function addFail(name, message) {
  const state = ensure(name);
  state.fail += 1;
  state.items.push(message);
}

function addWarn(name, message) {
  const state = ensure(name);
  state.warn += 1;
  state.warns.push(message);
}

function addNote(message) {
  notes.push(message);
}

function rel(file) {
  return path.relative(root, file).split(path.sep).join('/');
}

function exists(target) {
  return fs.existsSync(target);
}

function isFile(target) {
  try {
    return fs.statSync(target).isFile();
  } catch {
    return false;
  }
}

function extOf(file) {
  return path.extname(file).toLowerCase();
}

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'pack', 'build', '.gradle', 'bin', 'obj', 'vendor', 'coverage', '.vite', '.next', 'release', 'out', '.vercel']);

function walk(dir, skip) {
  const files = [];
  if (!exists(dir)) return files;
  const skipSet = skip || SKIP_DIRS;
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (skipSet.has(entry.name)) continue;
        stack.push(full);
      } else if (entry.isFile()) {
        files.push(full);
      }
    }
  }
  return files;
}

function readText(file) {
  try {
    const stat = fs.statSync(file);
    if (stat.size > 12 * 1024 * 1024) return null;
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function splitLines(text) {
  const lines = [];
  for (const raw of text.split('\n')) lines.push(raw.endsWith('\r') ? raw.slice(0, -1) : raw);
  return lines;
}

function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

const TEXT_EXT = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.json', '.html', '.css', '.txt', '.md', '.xml', '.gradle', '.java', '.kt', '.kts', '.cs', '.cpp', '.h', '.hpp', '.cc', '.cmake', '.map', '.svg', '.env', '.yml', '.yaml', '.toml', '.sh', '.ps1', '.properties']);

function isTextFile(file) {
  const base = path.basename(file).toLowerCase();
  return TEXT_EXT.has(extOf(file)) || base === 'cmakelists.txt';
}

const CENSUS_EXT = new Set(['.js', '.cjs', '.mjs', '.ts', '.tsx', '.cs']);
const ANDROID_EXT = new Set(['.java', '.cpp', '.h', '.xml', '.gradle']);
const COMMENT_EXT = new Set(['.css', '.html', '.jsx', '.kt', '.kts', '.hpp', '.cc', '.cxx']);

const census = new Set();
const commentFiles = new Set();

for (const name of ['src', 'electron', 'tests', 'scripts', 'server']) {
  const dir = path.join(root, name);
  for (const file of walk(dir)) {
    const ext = extOf(file);
    if (CENSUS_EXT.has(ext)) census.add(file);
    if (CENSUS_EXT.has(ext) || COMMENT_EXT.has(ext)) commentFiles.add(file);
  }
}

const androidMain = path.join(root, 'android', 'app', 'src', 'main');
for (const file of walk(androidMain)) {
  const ext = extOf(file);
  const base = path.basename(file);
  if (ANDROID_EXT.has(ext) || base === 'CMakeLists.txt' || ext === '.cmake') {
    census.add(file);
    commentFiles.add(file);
  } else if (COMMENT_EXT.has(ext)) {
    commentFiles.add(file);
  }
}

const viteConfig = path.join(root, 'vite.config.ts');
if (isFile(viteConfig)) {
  census.add(viteConfig);
  commentFiles.add(viteConfig);
}

function hasCredit(file, text) {
  const lines = splitLines(stripBom(text));
  let index = 0;
  while (index < lines.length && lines[index].trim() === '') index += 1;
  if (extOf(file) === '.xml') {
    if (index < lines.length && lines[index].trim().toLowerCase().startsWith('<?xml')) {
      index += 1;
      while (index < lines.length && lines[index].trim() === '') index += 1;
    }
  }
  const line = index < lines.length ? lines[index] : '';
  return line.includes('LOCY') && line.includes('Abalayla (Ammar)');
}

function isCredit(comment) {
  return comment.text.includes('LOCY') && comment.text.includes('Abalayla (Ammar)');
}

function isWordChar(ch) {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || ch === '_' || ch === '$';
}

function regexAllowed(text, index) {
  let j = index - 1;
  while (j >= 0) {
    const ch = text[j];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      j -= 1;
      continue;
    }
    break;
  }
  if (j < 0) return true;
  const prev = text[j];
  if ('(,=:[!&|?{};'.includes(prev)) return true;
  if (prev === '>' && j > 0 && text[j - 1] === '=') return true;
  if (prev === '+' || prev === '-' || prev === '*' || prev === '%' || prev === '~' || prev === '^') return true;
  if (isWordChar(prev)) {
    let k = j;
    while (k >= 0 && isWordChar(text[k])) k -= 1;
    const word = text.slice(k + 1, j + 1);
    return ['return', 'typeof', 'case', 'in', 'of', 'new', 'delete', 'void', 'throw', 'else', 'do', 'yield', 'await'].includes(word);
  }
  return false;
}

function scanC(text, template) {
  const found = [];
  const length = text.length;
  let i = 0;
  let line = 1;
  let state = 0;
  let start = 0;
  let startLine = 1;
  while (i < length) {
    const ch = text[i];
    if (state === 0) {
      if (ch === '/' && text[i + 1] === '/') {
        state = 1;
        i += 2;
        start = i;
        startLine = line;
        continue;
      }
      if (ch === '/' && text[i + 1] === '*') {
        state = 2;
        i += 2;
        start = i;
        startLine = line;
        continue;
      }
      if (ch === '/' && template && regexAllowed(text, i)) {
        i += 1;
        let inClass = false;
        while (i < length) {
          const c = text[i];
          if (c === '\\') {
            i += 2;
            continue;
          }
          if (c === '\n') {
            line += 1;
            break;
          }
          if (c === '[') inClass = true;
          else if (c === ']') inClass = false;
          else if (c === '/' && !inClass) {
            i += 1;
            break;
          }
          i += 1;
        }
        continue;
      }
      if (ch === "'") {
        state = 3;
        i += 1;
        continue;
      }
      if (ch === '"') {
        state = 4;
        i += 1;
        continue;
      }
      if (ch === '`' && template) {
        state = 5;
        i += 1;
        continue;
      }
      if (ch === '\n') line += 1;
      i += 1;
      continue;
    }
    if (state === 1) {
      if (ch === '\n') {
        found.push({ line: startLine, text: text.slice(start, i) });
        state = 0;
        line += 1;
      }
      i += 1;
      continue;
    }
    if (state === 2) {
      if (ch === '*' && text[i + 1] === '/') {
        found.push({ line: startLine, text: text.slice(start, i) });
        state = 0;
        i += 2;
        continue;
      }
      if (ch === '\n') line += 1;
      i += 1;
      continue;
    }
    if (ch === '\\') {
      if (text[i + 1] === '\n') line += 1;
      i += 2;
      continue;
    }
    if ((state === 3 && ch === "'") || (state === 4 && ch === '"') || (state === 5 && ch === '`')) {
      state = 0;
      i += 1;
      continue;
    }
    if (ch === '\n') {
      line += 1;
      if (state !== 5) state = 0;
    }
    i += 1;
  }
  if (state === 1 || state === 2) found.push({ line: startLine, text: text.slice(start, length) });
  return found;
}

function scanXml(text) {
  const found = [];
  let i = 0;
  let line = 1;
  while (i < text.length) {
    if (text.startsWith('<!--', i)) {
      const end = text.indexOf('-->', i + 4);
      const stop = end < 0 ? text.length : end;
      found.push({ line, text: text.slice(i + 4, stop) });
      for (let j = i; j < stop; j += 1) if (text[j] === '\n') line += 1;
      i = end < 0 ? text.length : end + 3;
      continue;
    }
    if (text[i] === '\n') line += 1;
    i += 1;
  }
  return found;
}

function scanCss(text) {
  const found = [];
  let i = 0;
  let line = 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      while (i < text.length) {
        if (text[i] === '\\') {
          i += 2;
          continue;
        }
        if (text[i] === quote) {
          i += 1;
          break;
        }
        if (text[i] === '\n') line += 1;
        i += 1;
      }
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const startLine = line;
      const start = i + 2;
      const end = text.indexOf('*/', start);
      const stop = end < 0 ? text.length : end;
      found.push({ line: startLine, text: text.slice(start, stop) });
      for (let j = i; j < stop; j += 1) if (text[j] === '\n') line += 1;
      i = end < 0 ? text.length : end + 2;
      continue;
    }
    if (ch === '\n') line += 1;
    i += 1;
  }
  return found;
}

function scanHash(text) {
  const found = [];
  const lines = splitLines(text);
  for (let n = 0; n < lines.length; n += 1) {
    const line = lines[n];
    let quote = '';
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (quote) {
        if (ch === '\\') {
          i += 1;
          continue;
        }
        if (ch === quote) quote = '';
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (ch === '#') {
        found.push({ line: n + 1, text: line.slice(i + 1) });
        break;
      }
    }
  }
  return found;
}

function commentKind(file) {
  const ext = extOf(file);
  const base = path.basename(file).toLowerCase();
  if (ext === '.xml' || ext === '.html') return 'xml';
  if (ext === '.css') return 'css';
  if (base === 'cmakelists.txt' || ext === '.cmake') return 'hash';
  return 'c';
}

function scanComments(file, text) {
  const kind = commentKind(file);
  if (kind === 'xml') return scanXml(text);
  if (kind === 'css') return scanCss(text);
  if (kind === 'hash') return scanHash(text);
  const ext = extOf(file);
  const template = ext === '.js' || ext === '.mjs' || ext === '.cjs' || ext === '.ts' || ext === '.tsx' || ext === '.jsx';
  return scanC(text, template);
}

for (const file of census) {
  const text = readText(file);
  if (text === null) continue;
  if (!hasCredit(file, text)) addFail('census', rel(file) + ': first line missing LOCY credit');
}

for (const file of commentFiles) {
  const text = readText(file);
  if (text === null) continue;
  for (const comment of scanComments(file, text)) {
    if (isCredit(comment)) continue;
    addFail('comments', rel(file) + ':' + comment.line + ': non-credit comment');
  }
}

const archiveRoot = path.join(root, 'local ai for mobile');
const ARCHIVE_EXT = new Set(['.java', '.cpp', '.h', '.hpp', '.cc', '.cxx', '.cs', '.gradle']);

if (exists(archiveRoot)) {
  const referencePrefix = rel(path.join(archiveRoot, 'reference')) + '/';
  for (const file of walk(archiveRoot)) {
    const ext = extOf(file);
    const base = path.basename(file);
    if (!ARCHIVE_EXT.has(ext) && base !== 'CMakeLists.txt') continue;
    const text = readText(file);
    if (text === null) continue;
    const name = rel(file);
    const fatal = !name.startsWith(referencePrefix);
    if (!hasCredit(file, text)) {
      if (fatal) addFail('census', name + ': first line missing LOCY credit');
      else addWarn('census', name + ': first line missing LOCY credit (reference)');
    }
    for (const comment of scanComments(file, text)) {
      if (isCredit(comment)) continue;
      if (fatal) addFail('comments', name + ':' + comment.line + ': non-credit comment');
      else addWarn('comments', name + ':' + comment.line + ': non-credit comment (reference)');
    }
  }
} else {
  addFail('archive', 'local ai for mobile/ is missing');
}

function verifyArchive() {
  const archive = path.join(root, 'local ai for mobile');
  if (!exists(archive)) {
    addFail('archive', 'local ai for mobile/ is missing');
    return;
  }
  const files = walk(archive);
  const names = files.map((file) => path.basename(file).toLowerCase());
  const rels = files.map((file) => rel(file).toLowerCase());
  const hasReadme = names.some((name) => name.startsWith('readme'));
  const hasEngine = names.some((name) => name.startsWith('llamaengine'));
  const hasServer = names.some((name) => name.startsWith('llamaserver'));
  const hasCpp = files.some((file) => rel(file).toLowerCase().includes('/cpp/') && ['.cpp', '.cc', '.h', '.hpp'].includes(extOf(file)));
  const hasJni = files.some((file) => extOf(file) === '.so');
  const hasReference = rels.some((name) => name.includes('/reference/'));
  if (!hasReadme) addFail('archive', 'missing README in local ai for mobile/');
  if (!hasEngine) addFail('archive', 'missing LlamaEngine* in local ai for mobile/');
  if (!hasServer) addFail('archive', 'missing LlamaServer* in local ai for mobile/');
  if (!hasCpp) addFail('archive', 'missing cpp sources in local ai for mobile/');
  if (!hasJni) addFail('archive', 'missing jniLibs .so in local ai for mobile/');
  if (!hasReference) addFail('archive', 'missing reference/ in local ai for mobile/');
}

const envPath = path.join(root, '.env');
const envKeys = [];
const secretValues = [];

if (isFile(envPath)) {
  const text = readText(envPath);
  if (text !== null) {
    for (const line of splitLines(text)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq < 0) continue;
      const key = trimmed.slice(0, eq).trim();
      if (!key) continue;
      envKeys.push(key);
      let value = trimmed.slice(eq + 1).trim();
      if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
        value = value.slice(1, -1);
      }
      const upper = key.toUpperCase();
      const secretish = upper.includes('KEY') || upper.includes('TOKEN') || upper.includes('SECRET') || upper.includes('PASSWORD') || upper.includes('CREDENTIAL');
      if (!secretish || value.length < 8) continue;
      const lower = value.toLowerCase();
      if (lower.startsWith('http') || lower.startsWith('your') || lower.startsWith('changeme') || lower.startsWith('example') || lower.startsWith('replace')) continue;
      secretValues.push({ key, value });
    }
  }
}

const seenValues = new Set();
const uniqueSecrets = secretValues.filter((secret) => {
  if (seenValues.has(secret.value)) return false;
  seenValues.add(secret.value);
  return true;
});

const SECRET_KEY_PREFIXES = ['sk-', 'sk_', 'pk_live_', 'pk_test_', 'ghp_', 'gho_', 'github_pat_', 'xoxb-', 'xoxp-', 'AKIA', 'ASIA', 'AIza', 'eyJhbGci', '-----BEGIN'];
const ENV_KEY_NAMES = ['LOCY_CLOUD_KEY', 'VITE_LOCY_CLOUD_KEY', 'LOCY_OCR_KEY', 'VITE_LOCY_OCR_KEY', 'LOCY_CF_API_TOKEN', 'LOCY_CF_ACCOUNT_ID'];

function isPlaceholderValue(value) {
  const lower = value.trim().toLowerCase();
  if (!lower) return true;
  if (lower.startsWith('your') || lower.startsWith('changeme') || lower.startsWith('example') || lower.startsWith('replace') || lower.startsWith('<') || lower.includes('...')) return true;
  return false;
}

function hardcodedKeyLines(file, text) {
  const lines = splitLines(text);
  const ext = extOf(file);
  const template = ext === '.js' || ext === '.mjs' || ext === '.cjs' || ext === '.ts' || ext === '.tsx';
  const found = new Set();
  for (let n = 0; n < lines.length; n += 1) {
    const line = lines[n];
    const spans = lineStringSpans(line, template);
    const mentionsKeyName = ENV_KEY_NAMES.some((keyName) => line.includes(keyName));
    for (const span of spans) {
      const value = span.text.trim();
      if (!value) continue;
      if (ENV_KEY_NAMES.includes(value)) continue;
      if (SECRET_KEY_PREFIXES.some((prefix) => value.startsWith(prefix))) {
        found.add(n + 1);
        continue;
      }
      if (!mentionsKeyName) continue;
      if (isPlaceholderValue(value)) continue;
      if (value.includes(' ') || value.includes('://') || value.startsWith('http') || value.startsWith('/')) continue;
      if (value.length < 8) continue;
      found.add(n + 1);
    }
  }
  return [...found];
}

function scanSecrets() {
  const dirs = ['src', 'electron', 'dist', 'android/app/src/main/assets/www', 'server'];
  const keyNames = ['VITE_LOCY_CLOUD_KEY', 'VITE_LOCY_OCR_KEY', 'LOCY_CLOUD_KEY'];
  const endpoints = ['api.ocrrouter.ai', 'backend.sovereigneg.com'];
  for (const dirName of dirs) {
    const dir = path.join(root, dirName);
    if (!exists(dir)) {
      addNote('secret scan skipped missing ' + dirName);
      continue;
    }
    for (const file of walk(dir)) {
      if (!isTextFile(file)) continue;
      const text = readText(file);
      if (text === null) continue;
      const name = rel(file);
      const ext = extOf(file);
      const isDoc = ext === '.md' || ext === '.txt';
      if (text.includes('ocr_live_')) addFail('secret-scan', name + ': contains ocr_live_ prefix');
      if (!isDoc) {
        if (dirName === 'server') {
          for (const lineNo of hardcodedKeyLines(file, text)) {
            addFail('secret-scan', name + ':' + lineNo + ': hardcoded key-like string');
          }
        } else {
          for (const keyName of keyNames) {
            if (text.includes(keyName)) addFail('secret-scan', name + ': references ' + keyName);
          }
        }
      }
      for (const secret of uniqueSecrets) {
        if (text.includes(secret.value)) addFail('secret-scan', name + ': contains value of ' + secret.key);
      }
      if (!isDoc && (dirName === 'src' || dirName === 'electron')) {
        for (const endpoint of endpoints) {
          if (text.includes(endpoint)) addFail('secret-scan', name + ': calls ' + endpoint + ' directly');
        }
      }
    }
  }
}

function checkApiBase() {
  const srcDir = path.join(root, 'src');
  if (!exists(srcDir)) {
    addFail('api-base', 'src/ is missing');
    return;
  }
  let found = false;
  for (const file of walk(srcDir)) {
    if (!isTextFile(file)) continue;
    const text = readText(file);
    if (text === null) continue;
    if (text.includes('locy-api-ammar.fly.dev') || text.includes('VITE_LOCY_API_BASE') || text.includes('LOCY_API_BASE')) {
      found = true;
      break;
    }
  }
  if (!found) addFail('api-base', 'src/ does not reference locy-api-ammar.fly.dev or the API base env var');
}

function checkFonts() {
  const badNames = ['aref ruqaa', 'aref-ruqaa'];
  for (const dirName of ['src', 'dist', 'site']) {
    const dir = path.join(root, dirName);
    if (!exists(dir)) {
      if (dirName !== 'src') addNote('font scan skipped missing ' + dirName);
      continue;
    }
    for (const file of walk(dir)) {
      if (!isTextFile(file)) continue;
      const text = readText(file);
      if (text === null) continue;
      const lower = text.toLowerCase();
      for (const bad of badNames) {
        if (lower.includes(bad)) addFail('font', rel(file) + ': references ' + bad);
      }
    }
  }
  const pkg = path.join(root, 'package.json');
  if (isFile(pkg)) {
    const text = readText(pkg);
    if (text !== null) {
      const lower = text.toLowerCase();
      for (const bad of badNames) {
        if (lower.includes(bad)) addFail('font', 'package.json: references ' + bad);
      }
    }
  }
  let hasPlex = false;
  const plexFiles = [path.join(root, 'index.html')];
  for (const dirName of ['src', 'site']) {
    const dir = path.join(root, dirName);
    if (exists(dir)) for (const file of walk(dir)) plexFiles.push(file);
  }
  for (const file of plexFiles) {
    if (!isFile(file) || !isTextFile(file)) continue;
    const text = readText(file);
    if (text !== null && text.includes('IBM Plex Sans Arabic')) {
      hasPlex = true;
      break;
    }
  }
  if (!hasPlex) addFail('font', 'IBM Plex Sans Arabic not found in font stack');
}

function checkMobile() {
  if (!exists(androidMain)) {
    addNote('mobile checks skipped: android main missing');
    return;
  }
  const cppDir = path.join(androidMain, 'cpp');
  if (exists(cppDir)) {
    const sources = walk(cppDir).filter((file) => ['.cpp', '.cc', '.c', '.h', '.hpp'].includes(extOf(file)));
    if (sources.length) addFail('mobile', 'android/app/src/main/cpp still has ' + sources.length + ' native source file(s)');
  }
  const jniDir = path.join(androidMain, 'jniLibs');
  if (exists(jniDir)) {
    const libs = walk(jniDir).filter((file) => extOf(file) === '.so');
    if (libs.length) addFail('mobile', 'android/app/src/main/jniLibs still has ' + libs.length + ' .so file(s)');
  }
  const tesseract = path.join(androidMain, 'assets', 'www', 'tesseract');
  if (exists(tesseract)) addFail('mobile', 'android assets/www/tesseract still present');
  for (const file of walk(path.join(root, 'android'))) {
    if (extOf(file) !== '.gradle') continue;
    const text = readText(file);
    if (text === null) continue;
    if (text.includes('externalNativeBuild')) addFail('mobile', rel(file) + ': contains externalNativeBuild');
    if (text.includes('locy.llamaDir')) addFail('mobile', rel(file) + ': contains locy.llamaDir');
  }
  for (const file of walk(androidMain)) {
    const ext = extOf(file);
    if (ext !== '.java' && ext !== '.kt') continue;
    const text = readText(file);
    if (text === null) continue;
    if (text.includes('liblocysrv')) addFail('mobile', rel(file) + ': references liblocysrv');
    if (text.includes('loadLibrary("locyllama")') || text.includes("loadLibrary('locyllama')")) addFail('mobile', rel(file) + ': loads locy llama library');
  }
}

const AI_WORD_RULE = 'flag standalone AI only as prose: comment text, markup text, or string literals that are not path-like or identifier-like tokens';
const AI_WORD_PATTERN = new RegExp('\\bAI\\b');

function looksLikePathOrIdentifier(value) {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (trimmed.includes('/') || trimmed.includes('\\')) return true;
  if (!trimmed.includes(' ')) return true;
  return false;
}

function lineStringSpans(line, template) {
  const spans = [];
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === "'" || ch === '"' || (ch === '`' && template)) {
      const quote = ch;
      const start = i + 1;
      i += 1;
      while (i < line.length) {
        if (line[i] === '\\') {
          i += 2;
          continue;
        }
        if (line[i] === quote) break;
        i += 1;
      }
      const end = Math.min(i, line.length);
      spans.push({ start, end, text: line.slice(start, end) });
    }
    i += 1;
  }
  return spans;
}

function checkAiWord() {
  const dirs = ['src', 'electron', 'android/app/src/main', 'src/locales', 'locales'];
  const seen = new Set();
  const hits = new Set();
  for (const dirName of dirs) {
    const dir = path.join(root, dirName);
    if (!exists(dir)) continue;
    for (const file of walk(dir)) {
      if (!isTextFile(file)) continue;
      const name = rel(file);
      if (seen.has(name)) continue;
      if (name.includes('/assets/www/') || name.startsWith('assets/www/')) continue;
      seen.add(name);
      const text = readText(file);
      if (text === null) continue;
      const ext = extOf(file);
      const template = ext === '.js' || ext === '.mjs' || ext === '.cjs' || ext === '.ts' || ext === '.tsx' || ext === '.jsx';
      const markup = ext === '.xml' || ext === '.html';
      const commentText = new Map();
      for (const comment of scanComments(file, text)) {
        const previous = commentText.get(comment.line) || '';
        commentText.set(comment.line, previous + ' ' + comment.text);
      }
      const lines = splitLines(text);
      for (let n = 0; n < lines.length; n += 1) {
        const line = lines[n];
        const lineNo = n + 1;
        const pattern = new RegExp('\\bAI\\b', 'g');
        const spans = markup ? [] : lineStringSpans(line, template);
        let match;
        while ((match = pattern.exec(line)) !== null) {
          const column = match.index;
          if (markup) {
            hits.add(name + ':' + lineNo);
            continue;
          }
          const span = spans.find((item) => column >= item.start && column < item.end);
          if (span) {
            if (!looksLikePathOrIdentifier(span.text)) hits.add(name + ':' + lineNo);
          } else {
            const comment = commentText.get(lineNo);
            if (comment && AI_WORD_PATTERN.test(comment)) hits.add(name + ':' + lineNo);
          }
        }
      }
    }
  }
  const list = [...hits];
  for (const hit of list.slice(0, 50)) addFail('ai-word', hit);
  if (list.length > 50) addNote('ai-word: ' + (list.length - 50) + ' more hit(s) not listed');
}

function checkEnv() {
  if (!isFile(envPath)) {
    addFail('env', 'root .env is missing');
    return;
  }
  for (const key of ['VITE_LOCY_CLOUD_KEY', 'VITE_LOCY_OCR_KEY']) {
    if (envKeys.includes(key)) addFail('env', key + ' must not be present in root .env');
  }
  for (const key of ['VITE_LOCY_API_BASE', 'LOCY_API_BASE']) {
    if (!envKeys.includes(key)) addFail('env', key + ' is missing from root .env');
  }
  if (!envKeys.includes('LOCY_CLOUD_BASE_URL')) addWarn('env', 'LOCY_CLOUD_BASE_URL is missing from root .env');
  if (!envKeys.some((key) => key.startsWith('LOCY_CF_'))) addWarn('env', 'no LOCY_CF_* keys in root .env');
  const duplicates = [...new Set(envKeys.filter((key, index) => envKeys.indexOf(key) !== index))];
  if (duplicates.length) addWarn('env', 'duplicate key(s): ' + duplicates.join(', '));
}

function checkPack() {
  const packDir = path.join(root, 'pack');
  if (!exists(packDir)) {
    addNote('pack absent, pack checks skipped');
    return;
  }
  const resources = path.join(packDir, 'win-unpacked', 'resources');
  if (exists(resources) && isFile(path.join(resources, '.env'))) {
    addFail('pack', '.env present in pack/win-unpacked/resources');
  }
}

if (!exists(path.join(root, 'dist'))) addNote('dist absent, dist scans skipped');

verifyArchive();
scanSecrets();
checkApiBase();
checkFonts();
checkMobile();
checkAiWord();
checkEnv();
checkPack();

const CHECK_NAMES = ['census', 'comments', 'archive', 'secret-scan', 'api-base', 'font', 'mobile', 'ai-word', 'env', 'pack'];
for (const name of CHECK_NAMES) ensure(name);

console.log('LOCY verify-fixes');
console.log('root: ' + root);
console.log('');

const names = [...states.keys()];
for (const name of names) {
  const state = states.get(name);
  const status = state.fail ? 'FAIL' : state.warn ? 'WARN' : 'PASS';
  const parts = [status];
  if (state.fail) parts.push(String(state.fail));
  if (state.warn) parts.push('warn ' + state.warn);
  console.log('[' + name + '] ' + parts.join(' '));
}

console.log('');

for (const name of names) {
  const state = states.get(name);
  if (!state.items.length) continue;
  console.log('FAIL [' + name + ']');
  for (const item of state.items.slice(0, 25)) console.log('  - ' + item);
  if (state.items.length > 25) console.log('  - ... and ' + (state.items.length - 25) + ' more');
}

for (const name of names) {
  const state = states.get(name);
  if (!state.warns.length) continue;
  console.log('WARN [' + name + ']');
  for (const item of state.warns.slice(0, 15)) console.log('  - ' + item);
  if (state.warns.length > 15) console.log('  - ... and ' + (state.warns.length - 15) + ' more');
}

if (notes.length) {
  console.log('NOTES');
  for (const note of notes) console.log('  - ' + note);
}

const failTotal = [...states.values()].reduce((total, state) => total + state.fail, 0);
const warnTotal = [...states.values()].reduce((total, state) => total + state.warn, 0);
console.log('');
console.log('summary: ' + failTotal + ' failure(s), ' + warnTotal + ' warning(s)');
process.exitCode = failTotal ? 1 : 0;
