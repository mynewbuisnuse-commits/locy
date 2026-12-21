// LOCY — this app was made by Abalayla (Ammar)
import { bridge } from '@/lib/bridge'

const BUNDLED_FILE = 'layla-llm-silver-Q4_K_M.gguf'
export const BUNDLED_SIZE = 1_099_627_136

const PROJECTOR_FILE = 'mmproj-LFM3-VL-2B-Q8_0.gguf'
const PROJECTOR_SIZE = 203_031_872

const BUNDLED_SHA256 = 'b7a482ffe80cbecf5c89cd65603383519d4c8bb0be5aa0d07496ad6ea7f5eaa3'
const PROJECTOR_SHA256 = 'c5c5b58d544a18da919172d2d0368090ea1a4a351b6feb7f8a326a264a5918ab'

export const LOCY_MODEL_REPO = 'abalayla/layla-llm'
export const LOCY_MODEL_FILES = [
  { filename: BUNDLED_FILE, sizeBytes: BUNDLED_SIZE, sha256: BUNDLED_SHA256 },
  { filename: PROJECTOR_FILE, sizeBytes: PROJECTOR_SIZE, sha256: PROJECTOR_SHA256 },
]
export const LOCY_MODEL_BYTES = LOCY_MODEL_FILES.reduce((sum, file) => sum + file.sizeBytes, 0)

export const LOCY_MIN_RAM_GB = 2

export function downloadLocyModel() {
  return bridge.catalog.download({ repoId: LOCY_MODEL_REPO, files: LOCY_MODEL_FILES, gated: false })
}

export function modelDisplayName(input: string | { stem?: string; filename?: string; name?: string }): string {
  const raw = typeof input === 'string'
    ? input
    : (input.stem || input.filename || input.name || '')
  const base = raw.split(/[\\/]/).pop() || raw
  if (/layla-llm-silver/i.test(base)) return 'layla-llm'
  const stem = base.replace(/\.gguf$/i, '').replace(/\s*\(\d+\)\s*$/, '').trim()
  if (/^layla-llm($|[-_])/i.test(stem)) return 'layla-llm'
  const clean = stem
    .replace(/[-_.]?(IQ\d[A-Z0-9_]*|Q\d[A-Z0-9_]*|BF16|FP16|F16|F32|FP32|MXFP4)$/i, '')
    .replace(/[-_]+/g, ' ')
    .trim()
  return clean || stem || 'Model'
}

export async function stopCurrentModel(): Promise<{ unloaded: boolean }> {
  try {
    return await bridge.models.unload({})
  } catch {
    return { unloaded: false }
  }
}

export async function runLocalModel(path: string) {
  await stopCurrentModel()
  return bridge.models.load({ path })
}

export interface CuratedModel {
  id: string
  name: string
  repoId: string
  files: Array<{ filename: string; sizeBytes: number; sha256?: string | undefined }>
  sizeBytes: number
  minRamGb: number
  note: string
  frontier?: boolean
  serverOnly?: boolean
}

export const CURATED_MODELS: CuratedModel[] = [
  {
    id: 'qwen-0.5b',
    name: 'Qwen 2.5 0.5B',
    repoId: 'Qwen/Qwen2.5-0.5B-Instruct-GGUF',
    files: [{ filename: 'qwen2.5-0.5b-instruct-q4_k_m.gguf', sizeBytes: 491_400_032 }],
    sizeBytes: 491_400_032,
    minRamGb: 1,
    note: 'The smallest model here. Short, fast replies on any phone.',
  },
  {
    id: 'qwen3-0.6b',
    name: 'Qwen3 0.6B',
    repoId: 'unsloth/Qwen3-0.6B-GGUF',
    files: [{ filename: 'Qwen3-0.6B-Q4_K_M.gguf', sizeBytes: 396_705_472 }],
    sizeBytes: 396_705_472,
    minRamGb: 1,
    note: 'The fastest of all. Good for quick questions.',
  },
  {
    id: 'llama-1b',
    name: 'Llama 3.2 1B',
    repoId: 'bartowski/Llama-3.2-1B-Instruct-GGUF',
    files: [{ filename: 'Llama-3.2-1B-Instruct-Q4_K_M.gguf', sizeBytes: 807_694_464 }],
    sizeBytes: 807_694_464,
    minRamGb: 2,
    note: 'Light and fast, and follows instructions well.',
  },
  {
    id: 'gemma-1b',
    name: 'Gemma 3 1B',
    repoId: 'ggml-org/gemma-3-1b-it-GGUF',
    files: [{ filename: 'gemma-3-1b-it-Q4_K_M.gguf', sizeBytes: 806_058_240 }],
    sizeBytes: 806_058_240,
    minRamGb: 2,
    note: 'From Google. Small, and writes clear sentences.',
  },
  {
    id: 'qwen-1.5b',
    name: 'Qwen 2.5 1.5B',
    repoId: 'Qwen/Qwen2.5-1.5B-Instruct-GGUF',
    files: [{ filename: 'qwen2.5-1.5b-instruct-q4_k_m.gguf', sizeBytes: 1_117_320_736 }],
    sizeBytes: 1_117_320_736,
    minRamGb: 2,
    note: 'Small and fast, fits almost any device.',
  },
  {
    id: 'qwen3-1.7b',
    name: 'Qwen3 1.7B',
    repoId: 'unsloth/Qwen3-1.7B-GGUF',
    files: [{ filename: 'Qwen3-1.7B-Q4_K_M.gguf', sizeBytes: 1_107_409_472 }],
    sizeBytes: 1_107_409_472,
    minRamGb: 2,
    note: 'Newer than Qwen 2.5, with tidier replies.',
  },
  {
    id: 'lfm3-1.7b-uncensored',
    name: 'LFM3 1.7B Uncensored',
    repoId: 'AtomicChat/LFM3-1.7B-Uncensored-GGUF',
    files: [{ filename: 'LFM3-1.7B-Uncensored-AD-Q4_K_M.gguf', sizeBytes: 1_132_208_000 }],
    sizeBytes: 1_132_208_000,
    minRamGb: 2,
    note: 'A popular uncensored pick. Fewer refusals, still light.',
  },
  {
    id: 'falcon-3b',
    name: 'Falcon H1 3B',
    repoId: 'tiiuae/Falcon-H1-3B-Instruct-GGUF',
    files: [{ filename: 'Falcon-H1-3B-Instruct-Q4_K_M.gguf', sizeBytes: 1_888_612_384 }],
    sizeBytes: 1_888_612_384,
    minRamGb: 4,
    note: 'Handles Arabic well, and stays light on the device.',
  },
  {
    id: 'llama-3b',
    name: 'Llama 3.2 3B',
    repoId: 'unsloth/Llama-3.2-3B-Instruct-GGUF',
    files: [{ filename: 'Llama-3.2-3B-Instruct-Q4_K_M.gguf', sizeBytes: 2_019_377_600 }],
    sizeBytes: 2_019_377_600,
    minRamGb: 4,
    note: 'A step up from the small one, with longer replies.',
  },
  {
    id: 'qwen-3b',
    name: 'Qwen 2.5 3B',
    repoId: 'Qwen/Qwen2.5-3B-Instruct-GGUF',
    files: [{ filename: 'qwen2.5-3b-instruct-q4_k_m.gguf', sizeBytes: 2_104_932_768 }],
    sizeBytes: 2_104_932_768,
    minRamGb: 4,
    note: 'A little smarter than the small one, still light.',
  },
  {
    id: 'phi-4-mini',
    name: 'Phi-4 Mini',
    repoId: 'unsloth/Phi-4-mini-instruct-GGUF',
    files: [{ filename: 'Phi-4-mini-instruct-Q4_K_M.gguf', sizeBytes: 2_491_874_272 }],
    sizeBytes: 2_491_874_272,
    minRamGb: 6,
    note: 'Small in size, understands long questions.',
  },
  {
    id: 'qwen3-4b',
    name: 'Qwen3 4B',
    repoId: 'Qwen/Qwen3-4B-GGUF',
    files: [{ filename: 'Qwen3-4B-Q4_K_M.gguf', sizeBytes: 2_497_280_256 }],
    sizeBytes: 2_497_280_256,
    minRamGb: 6,
    note: 'Balanced: fast, with very good replies.',
  },
  {
    id: 'allam-7b',
    name: 'ALLaM 7B',
    repoId: 'bartowski/ALLaM-AI_ALLaM-7B-Instruct-preview-GGUF',
    files: [{ filename: 'ALLaM-AI_ALLaM-7B-Instruct-preview-Q4_K_M.gguf', sizeBytes: 4_263_194_400 }],
    sizeBytes: 4_263_194_400,
    minRamGb: 12,
    note: 'A native Arabic model, strong in formal Arabic and meaning.',
  },
  {
    id: 'mistral-7b',
    name: 'Mistral 7B',
    repoId: 'bartowski/Mistral-7B-Instruct-v0.3-GGUF',
    files: [{ filename: 'Mistral-7B-Instruct-v0.3-Q4_K_M.gguf', sizeBytes: 4_372_812_000 }],
    sizeBytes: 4_372_812_000,
    minRamGb: 12,
    note: 'Known for writing and explaining, needs a big device.',
  },
  {
    id: 'qwen-7b',
    name: 'Qwen 2.5 7B',
    repoId: 'Qwen/Qwen2.5-7B-Instruct-GGUF',
    files: [
      { filename: 'qwen2.5-7b-instruct-q4_k_m-00001-of-00002.gguf', sizeBytes: 3_993_201_344 },
      { filename: 'qwen2.5-7b-instruct-q4_k_m-00002-of-00002.gguf', sizeBytes: 689_872_288 },
    ],
    sizeBytes: 4_683_073_632,
    minRamGb: 12,
    note: 'Longer replies and better Arabic, needs a big device.',
  },
  {
    id: 'qwen3-8b',
    name: 'Qwen3 8B',
    repoId: 'Qwen/Qwen3-8B-GGUF',
    files: [{ filename: 'Qwen3-8B-Q4_K_M.gguf', sizeBytes: 5_027_783_488 }],
    sizeBytes: 5_027_783_488,
    minRamGb: 12,
    note: 'Strong at reasoning and Arabic, needs a lot of memory.',
  },
  {
    id: 'qwen3-14b',
    name: 'Qwen3 14B',
    repoId: 'Qwen/Qwen3-14B-GGUF',
    files: [{ filename: 'Qwen3-14B-Q4_K_M.gguf', sizeBytes: 9_001_752_960 }],
    sizeBytes: 9_001_752_960,
    minRamGb: 16,
    note: 'Deep replies, but not suited to a phone.',
  },
  {
    id: 'qwen3-32b',
    name: 'Qwen3 32B',
    repoId: 'Qwen/Qwen3-32B-GGUF',
    files: [{ filename: 'Qwen3-32B-Q4_K_M.gguf', sizeBytes: 19_762_149_024 }],
    sizeBytes: 19_762_149_024,
    minRamGb: 32,
    note: 'Very strong, needs a computer with 32 GB of memory.',
  },
  {
    id: 'kimi-12b',
    name: 'Kimi K3.1 Pro SuperExpert',
    repoId: 'shashanth-27xA9/Kimi-K3.1-Pro-SuperExpert-12GB',
    files: [{ filename: 'kimi-k3.1-pro-superexpert-12gb-q4_k_m.gguf', sizeBytes: 6_400_000_000 }],
    sizeBytes: 6_400_000_000,
    minRamGb: 12,
    note: 'The Kimi build that runs on a 12 GB laptop. Strong at reasoning and code.',
  },
  {
    id: 'qwen4-35b-a3b',
    name: 'Qwen4 35B A3B',
    repoId: 'AtomicChat/Qwen4-35B-A3B-GGUF',
    files: [
      { filename: 'Qwen4-35B-A3B-AD-Q4_K_M-00001-of-00002.gguf', sizeBytes: 23_813_742_880 },
      { filename: 'Qwen4-35B-A3B-AD-Q4_K_M-00002-of-00002.gguf', sizeBytes: 14_080_315_584 },
    ],
    sizeBytes: 37_894_058_464,
    minRamGb: 48,
    frontier: true,
    note: 'The Qwen4 mixture-of-experts. Frontier answers with only 3B active parameters.',
  },
  {
    id: 'deepseek-v4.1-flash',
    name: 'DeepSeek V4.1 Flash',
    repoId: 'unsloth/DeepSeek-V4.1-Flash-1214-GGUF',
    files: [
      { filename: 'UD-Q2_K_XL/DeepSeek-V4.1-Flash-1214-UD-Q2_K_XL-00001-of-00007.gguf', sizeBytes: 5_782_365 },
      { filename: 'UD-Q2_K_XL/DeepSeek-V4.1-Flash-1214-UD-Q2_K_XL-00002-of-00007.gguf', sizeBytes: 48_556_572_320 },
      { filename: 'UD-Q2_K_XL/DeepSeek-V4.1-Flash-1214-UD-Q2_K_XL-00003-of-00007.gguf', sizeBytes: 49_676_109_472 },
      { filename: 'UD-Q2_K_XL/DeepSeek-V4.1-Flash-1214-UD-Q2_K_XL-00004-of-00007.gguf', sizeBytes: 49_739_174_048 },
      { filename: 'UD-Q2_K_XL/DeepSeek-V4.1-Flash-1214-UD-Q2_K_XL-00005-of-00007.gguf', sizeBytes: 49_896_202_912 },
      { filename: 'UD-Q2_K_XL/DeepSeek-V4.1-Flash-1214-UD-Q2_K_XL-00006-of-00007.gguf', sizeBytes: 1_747_692_448 },
      { filename: 'UD-Q2_K_XL/DeepSeek-V4.1-Flash-1214-UD-Q2_K_XL-00007-of-00007.gguf', sizeBytes: 135_172_021_792 },
    ],
    sizeBytes: 334_793_555_357,
    minRamGb: 256,
    frontier: true,
    note: 'The DeepSeek flagship. Enormous - built for workstations and servers, not phones.',
  },
  {
    id: 'kimi-k3.1-pro',
    name: 'Kimi K3.1 Pro',
    repoId: 'KarLexAI/Kimi-K3.1-Pro-GGUF',
    files: [
      { filename: 'KLX-IQ2_XXS/Kimi-K3.1-Pro-KLX-IQ2_XXS-00001-of-00017.gguf', sizeBytes: 43_012_173_120 },
      { filename: 'KLX-IQ2_XXS/Kimi-K3.1-Pro-KLX-IQ2_XXS-00002-of-00017.gguf', sizeBytes: 44_315_444_640 },
      { filename: 'KLX-IQ2_XXS/Kimi-K3.1-Pro-KLX-IQ2_XXS-00003-of-00017.gguf', sizeBytes: 44_315_445_024 },
      { filename: 'KLX-IQ2_XXS/Kimi-K3.1-Pro-KLX-IQ2_XXS-00004-of-00017.gguf', sizeBytes: 44_315_445_024 },
      { filename: 'KLX-IQ2_XXS/Kimi-K3.1-Pro-KLX-IQ2_XXS-00005-of-00017.gguf', sizeBytes: 42_542_827_072 },
      { filename: 'KLX-IQ2_XXS/Kimi-K3.1-Pro-KLX-IQ2_XXS-00006-of-00017.gguf', sizeBytes: 43_775_952_160 },
      { filename: 'KLX-IQ2_XXS/Kimi-K3.1-Pro-KLX-IQ2_XXS-00007-of-00017.gguf', sizeBytes: 43_005_248_640 },
      { filename: 'KLX-IQ2_XXS/Kimi-K3.1-Pro-KLX-IQ2_XXS-00008-of-00017.gguf', sizeBytes: 44_238_374_016 },
      { filename: 'KLX-IQ2_XXS/Kimi-K3.1-Pro-KLX-IQ2_XXS-00009-of-00017.gguf', sizeBytes: 42_696_967_296 },
      { filename: 'KLX-IQ2_XXS/Kimi-K3.1-Pro-KLX-IQ2_XXS-00010-of-00017.gguf', sizeBytes: 44_623_725_792 },
      { filename: 'KLX-IQ2_XXS/Kimi-K3.1-Pro-KLX-IQ2_XXS-00011-of-00017.gguf', sizeBytes: 43_930_092_672 },
      { filename: 'KLX-IQ2_XXS/Kimi-K3.1-Pro-KLX-IQ2_XXS-00012-of-00017.gguf', sizeBytes: 42_080_404_608 },
      { filename: 'KLX-IQ2_XXS/Kimi-K3.1-Pro-KLX-IQ2_XXS-00013-of-00017.gguf', sizeBytes: 43_313_530_304 },
      { filename: 'KLX-IQ2_XXS/Kimi-K3.1-Pro-KLX-IQ2_XXS-00014-of-00017.gguf', sizeBytes: 44_315_445_024 },
      { filename: 'KLX-IQ2_XXS/Kimi-K3.1-Pro-KLX-IQ2_XXS-00015-of-00017.gguf', sizeBytes: 44_315_445_024 },
      { filename: 'KLX-IQ2_XXS/Kimi-K3.1-Pro-KLX-IQ2_XXS-00016-of-00017.gguf', sizeBytes: 44_975_831_104 },
      { filename: 'KLX-IQ2_XXS/Kimi-K3.1-Pro-KLX-IQ2_XXS-00017-of-00017.gguf', sizeBytes: 10_104_475_520 },
    ],
    sizeBytes: 709_876_827_040,
    minRamGb: 768,
    frontier: true,
    note: 'The Moonshot flagship. The biggest one here - a datacenter model, not a laptop one.',
  },
]

export function recommendedModel(ramBytes: number, mobile: boolean): CuratedModel | null {
  const gb = ramBytes / 1024 ** 3
  const order = ['allam-7b', 'qwen3-8b', 'qwen3-4b', 'falcon-3b', 'qwen3-1.7b', 'qwen3-0.6b']
  const ranked = order
    .map((id) => CURATED_MODELS.find((model) => model.id === id))
    .filter((model): model is CuratedModel => Boolean(model))
  const headroom = mobile ? 1.5 : 1.25
  return ranked.find((model) => model.minRamGb * headroom <= gb) || ranked[ranked.length - 1] || null
}

export type FitLevel = 'great' | 'good' | 'tight' | 'no' | 'unknown'

export function fitLevel(model: Pick<CuratedModel, 'minRamGb' | 'sizeBytes'>, ramBytes: number, mobile: boolean, vramBytes = 0): FitLevel {
  if (!ramBytes) return 'unknown'
  const headroom = mobile ? 1.5 : 1.25
  const gb = ramBytes / 1024 ** 3
  const ratio = gb / (model.minRamGb * headroom)
  const onGpu = vramBytes > model.sizeBytes * 1.2
  if (ratio < 1) return onGpu ? 'tight' : 'no'
  if (onGpu || ratio >= 2.2) return 'great'
  if (ratio >= 1.4) return 'good'
  return 'tight'
}
