/**
 * Small JSON parser that preserves integer literals outside IEEE-754's safe
 * range as decimal strings. Tokscale currently emits ordinary safe integers,
 * but usage counters are monetary/accounting data: silently rounding a future
 * large value would violate the collection contract.
 */
export function parseJsonLossless(text: string): unknown {
  const parser = new Parser(text)
  const value = parser.value()
  parser.space()
  if (!parser.end()) throw new Error(`unexpected trailing JSON at byte ${parser.pos}`)
  return value
}

class Parser {
  pos = 0
  constructor(readonly text: string) {}

  end(): boolean {
    return this.pos >= this.text.length
  }

  space(): void {
    while (/\s/.test(this.text[this.pos] ?? '')) this.pos += 1
  }

  value(): unknown {
    this.space()
    const ch = this.text[this.pos]
    if (ch === '{') return this.object()
    if (ch === '[') return this.array()
    if (ch === '"') return this.string()
    if (ch === 't') return this.literal('true', true)
    if (ch === 'f') return this.literal('false', false)
    if (ch === 'n') return this.literal('null', null)
    return this.number()
  }

  literal(raw: string, value: unknown): unknown {
    if (!this.text.startsWith(raw, this.pos)) throw new Error(`invalid JSON at byte ${this.pos}`)
    this.pos += raw.length
    return value
  }

  object(): Record<string, unknown> {
    this.pos += 1
    const out: Record<string, unknown> = {}
    this.space()
    if (this.text[this.pos] === '}') {
      this.pos += 1
      return out
    }
    for (;;) {
      this.space()
      if (this.text[this.pos] !== '"') throw new Error(`object key expected at byte ${this.pos}`)
      const key = this.string()
      this.space()
      if (this.text[this.pos] !== ':') throw new Error(`colon expected at byte ${this.pos}`)
      this.pos += 1
      out[key] = this.value()
      this.space()
      const ch = this.text[this.pos]
      if (ch === '}') {
        this.pos += 1
        return out
      }
      if (ch !== ',') throw new Error(`comma expected at byte ${this.pos}`)
      this.pos += 1
    }
  }

  array(): unknown[] {
    this.pos += 1
    const out: unknown[] = []
    this.space()
    if (this.text[this.pos] === ']') {
      this.pos += 1
      return out
    }
    for (;;) {
      out.push(this.value())
      this.space()
      const ch = this.text[this.pos]
      if (ch === ']') {
        this.pos += 1
        return out
      }
      if (ch !== ',') throw new Error(`comma expected at byte ${this.pos}`)
      this.pos += 1
    }
  }

  string(): string {
    this.pos += 1
    let out = ''
    for (;;) {
      if (this.end()) throw new Error('unterminated JSON string')
      const ch = this.text[this.pos]
      if (ch === '"') {
        this.pos += 1
        return out
      }
      if (ch === '\\') {
        this.pos += 1
        const esc = this.text[this.pos]
        if (esc === 'u') {
          const hex = this.text.slice(this.pos + 1, this.pos + 5)
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new Error(`bad unicode escape at byte ${this.pos}`)
          out += String.fromCharCode(parseInt(hex, 16))
          this.pos += 5
        } else {
          const table: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' }
          if (!(esc in table)) throw new Error(`bad escape at byte ${this.pos}`)
          out += table[esc]
          this.pos += 1
        }
      } else {
        out += ch
        this.pos += 1
      }
    }
  }

  number(): number | string {
    const start = this.pos
    if (this.text[this.pos] === '-') this.pos += 1
    while (/[0-9]/.test(this.text[this.pos] ?? '')) this.pos += 1
    let integerDigits = this.text.slice(start, this.pos).replace(/^-/, '')
    if (integerDigits.length > 1 && integerDigits.startsWith('0')) throw new Error(`bad number at byte ${start}`)
    if (this.text[this.pos] === '.') {
      this.pos += 1
      if (!/[0-9]/.test(this.text[this.pos] ?? '')) throw new Error(`bad number at byte ${start}`)
      while (/[0-9]/.test(this.text[this.pos] ?? '')) this.pos += 1
    }
    if (this.text[this.pos] === 'e' || this.text[this.pos] === 'E') {
      this.pos += 1
      if (this.text[this.pos] === '+' || this.text[this.pos] === '-') this.pos += 1
      if (!/[0-9]/.test(this.text[this.pos] ?? '')) throw new Error(`bad exponent at byte ${start}`)
      while (/[0-9]/.test(this.text[this.pos] ?? '')) this.pos += 1
    }
    const raw = this.text.slice(start, this.pos)
    if (raw === '' || raw === '-') throw new Error(`value expected at byte ${start}`)
    if (!/[.eE]/.test(raw)) {
      const digits = raw.replace(/^-/, '')
      const negative = raw.startsWith('-')
      const magnitude = BigInt(digits)
      const limit = BigInt(Number.MAX_SAFE_INTEGER) + (negative ? 1n : 0n)
      if (magnitude > limit) return raw
    }
    const value = Number(raw)
    if (!Number.isFinite(value)) throw new Error(`non-finite number at byte ${start}`)
    return value
  }
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(',')}}`
}
