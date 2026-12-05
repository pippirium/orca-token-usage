import type { Amount, Count, TokenBuckets } from './model'

export function parseCount(value: unknown): Count | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value)
  if (typeof value === 'string' && /^(0|[1-9][0-9]*)$/.test(value)) return value
  return null
}

export function requireCount(value: unknown, field: string, errors: string[]): Count | null {
  const parsed = parseCount(value)
  if (parsed === null) errors.push(`${field} is not a non-negative safe integer`)
  return parsed
}

export function addCount(a: Count | null, b: Count | null): Count | null {
  if (a === null || b === null) return null
  return (BigInt(a) + BigInt(b)).toString()
}

export function sumCounts(values: readonly (Count | null)[]): Count | null {
  let total = 0n
  for (const value of values) {
    if (value === null) return null
    total += BigInt(value)
  }
  return total.toString()
}

export function compareCount(a: Count, b: Count): number {
  const left = BigInt(a)
  const right = BigInt(b)
  return left === right ? 0 : left < right ? -1 : 1
}

export function positiveCount(value: Count | null): boolean {
  return value !== null && BigInt(value) > 0n
}

export function emptyBuckets(): TokenBuckets {
  return { input: null, output: null, cacheRead: null, cacheWrite: null, reasoning: null, total: null }
}

export function zeroBuckets(): TokenBuckets {
  return { input: '0', output: '0', cacheRead: '0', cacheWrite: '0', reasoning: '0', total: '0' }
}

export function addBuckets(target: TokenBuckets, source: TokenBuckets): TokenBuckets {
  target.input = addCount(target.input, source.input)
  target.output = addCount(target.output, source.output)
  target.cacheRead = addCount(target.cacheRead, source.cacheRead)
  target.cacheWrite = addCount(target.cacheWrite, source.cacheWrite)
  target.reasoning = addCount(target.reasoning, source.reasoning)
  target.total = addCount(target.total, source.total)
  return target
}

export function bucketsFrom(source: TokenBuckets): TokenBuckets {
  return {
    input: source.input,
    output: source.output,
    cacheRead: source.cacheRead,
    cacheWrite: source.cacheWrite,
    reasoning: source.reasoning,
    total: source.total
  }
}

export function formatCount(value: Count | null | undefined): string {
  if (value === null || value === undefined) return '—'
  const n = BigInt(value)
  if (n < 1000n) return n.toString()
  if (n < 1_000_000n) return `${trimDecimal(Number(n) / 1000)}K`
  if (n < 1_000_000_000n) return `${trimDecimal(Number(n) / 1_000_000)}M`
  return `${trimDecimal(Number(n) / 1_000_000_000)}B`
}

function trimDecimal(value: number): string {
  return value >= 100 ? value.toFixed(0) : value.toFixed(1).replace(/\.0$/, '')
}

export function parseAmount(value: unknown): Amount | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return decimalString(value)
  if (typeof value === 'string' && /^(0|[1-9][0-9]*)(\.[0-9]+)?$/.test(value)) return value
  return null
}

function decimalString(value: number): string {
  if (Object.is(value, Math.trunc(value))) return String(Math.trunc(value))
  const text = String(value)
  if (!text.includes('e')) return text
  return value.toFixed(12).replace(/0+$/, '').replace(/\.$/, '')
}

export function addAmount(a: Amount | null, b: Amount | null): Amount | null {
  if (a === null || b === null) return null
  return addDecimalStrings(a, b)
}

export function sumAmounts(values: readonly (Amount | null)[]): Amount | null {
  let seen = false
  let total = '0'
  for (const value of values) {
    if (value === null) continue
    seen = true
    total = addDecimalStrings(total, value)
  }
  return seen ? total : null
}

/** Exact non-negative decimal addition. Amounts are display-rounded only at the final UI boundary. */
export function addDecimalStrings(a: string, b: string): string {
  const left = decimalParts(a)
  const right = decimalParts(b)
  const scale = Math.max(left.scale, right.scale)
  const sum = left.integer * 10n ** BigInt(scale - left.scale) + right.integer * 10n ** BigInt(scale - right.scale)
  return formatScaledDecimal(sum, scale)
}

/** Exact multiplication of non-negative decimal strings, used for cached FX conversion. */
export function multiplyAmounts(amount: Amount, multiplier: Amount): Amount {
  const left = decimalParts(amount)
  const right = decimalParts(multiplier)
  return formatScaledDecimal(left.integer * right.integer, left.scale + right.scale)
}

function decimalParts(value: string): { integer: bigint; scale: number } {
  if (!/^(0|[1-9][0-9]*)(\.[0-9]+)?$/.test(value)) throw new Error(`invalid non-negative decimal amount: ${value}`)
  const [whole, fraction = ''] = value.split('.')
  return { integer: BigInt(`${whole}${fraction}`), scale: fraction.length }
}

function formatScaledDecimal(value: bigint, scale: number): string {
  const raw = value.toString().padStart(scale + 1, '0')
  const whole = scale === 0 ? raw : raw.slice(0, -scale)
  const fraction = scale === 0 ? '' : raw.slice(-scale).replace(/0+$/, '')
  return fraction ? `${whole}.${fraction}` : whole
}

export function formatUsd(value: Amount | null | undefined): string {
  if (value === null || value === undefined) return '—'
  const amount = Number(value)
  if (amount !== 0 && amount < 0.01) return `$${amount.toPrecision(2)}`
  return `$${amount.toFixed(2)}`
}

export function formatJpy(value: Amount | null | undefined): string {
  if (value === null || value === undefined) return '—'
  return `¥${Math.round(Number(value)).toLocaleString('en-US')}`
}
