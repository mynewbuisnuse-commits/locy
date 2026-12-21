// LOCY — this app was made by Abalayla (Ammar)

interface PickableCatalogFile {
  filename: string
  parts?: string[]
  split?: boolean
  sizeBytes: number
  sha256?: string | undefined
  partSizes?: Record<string, number> | undefined
  partOids?: Record<string, string | null | undefined> | undefined
  quantization?: string | null
  projector?: boolean
  compatibility?: { status?: string } | null
}

interface ResolvedFile {
  filename: string
  sizeBytes: number
  sha256?: string | undefined
}

const QUANT_PREFERENCE = [
  'Q4_K_M', 'Q8_0', 'Q6_K', 'Q5_K_M', 'Q5_K_S', 'Q4_K_S', 'Q4_K', 'Q4_1', 'Q4_0',
  'Q3_K_M', 'Q3_K_L', 'Q3_K_S', 'IQ4_XS', 'IQ4_NL', 'IQ3_XXS', 'IQ3_XS', 'Q2_K', 'IQ2_XXS', 'IQ1_S',
]

function quantRank(file: PickableCatalogFile): number {
  const quant = String(file.quantization || '').toUpperCase()
  const index = QUANT_PREFERENCE.indexOf(quant)
  return index < 0 ? QUANT_PREFERENCE.length : index
}

export function pickDefaultCatalogFile<T extends PickableCatalogFile>(files: T[]): T | null {
  const mains = files.filter((file) => !file.projector && (file.parts?.length || file.filename))
  if (!mains.length) return null
  return [...mains].sort((a, b) =>
    quantRank(a) - quantRank(b)
    || Number(a.compatibility?.status === 'insufficient') - Number(b.compatibility?.status === 'insufficient')
    || b.sizeBytes - a.sizeBytes,
  )[0]
}

export function pickDefaultCatalogFiles(files: PickableCatalogFile[]): ResolvedFile[] {
  const main = pickDefaultCatalogFile(files)
  if (!main) return []
  const chosen = [main, ...files.filter((file) => file.projector)]
  const resolved: ResolvedFile[] = []
  for (const file of chosen) {
    const parts = file.parts?.length ? file.parts : [file.filename]
    for (const part of parts) {
      resolved.push({
        filename: part,
        sizeBytes: file.split ? Number(file.partSizes?.[part] ?? 0) || 0 : Number(file.sizeBytes) || 0,
        sha256: file.split ? file.partOids?.[part] || undefined : file.sha256 || file.partOids?.[part] || undefined,
      })
    }
  }
  return resolved
}
