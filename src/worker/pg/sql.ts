// The portal's SQL is written for SQLite (D1). The Vercel deployment runs on
// Postgres, so every statement passes through here on the way to the driver:
// the differences the portal actually uses are rewritten, and anything this
// does not handle is refused loudly rather than sent to Postgres to fail in a
// confusing place (or, worse, to succeed with different semantics).

/** strftime codes the portal uses, mapped onto Postgres to_char patterns. */
const CHART: Record<string, string> = {
  Y: 'YYYY',
  m: 'MM',
  d: 'DD',
  H: 'HH24',
  M: 'MI',
  S: 'SS',
  f: 'SS.MS',
  j: 'DDD',
  W: 'WW',
}

function pgFormat(format: string): string {
  let out = ''
  for (let index = 0; index < format.length; index += 1) {
    const char = format[index]
    if (char === '%' && index + 1 < format.length) {
      index += 1
      const mapped = CHART[format[index]]
      if (!mapped) throw new Error(`strftime code %${format[index]} has no Postgres mapping`)
      out += mapped
      continue
    }
    // A literal in the pattern has to be quoted so to_char copies it through.
    out += char === '"' ? '\\"' : `"${char}"`
  }
  return out
}

/**
 * `pragma_table_info('t')` is how the schema code reads a table's shape. It is
 * answered from information_schema as a table-valued subquery, so the caller's
 * own WHERE, COUNT and aliases keep working: the subquery exposes the column
 * names SQLite's pragma does (`name`, `type`, `"notnull"`, `dflt_value`, plus
 * `required`, which `db.ts` reads).
 */
function rewritePragma(sql: string): string {
  return sql.replace(
    /pragma_table_info\s*\(\s*'((?:[^']|'')*)'\s*\)/gi,
    (_match, raw: string) => {
      const table = raw.replace(/''/g, "'").replace(/'/g, "''")
      return `(SELECT column_name AS name,
       CASE data_type
         WHEN 'bigint' THEN 'INTEGER'
         WHEN 'integer' THEN 'INTEGER'
         WHEN 'smallint' THEN 'INTEGER'
         WHEN 'double precision' THEN 'REAL'
         WHEN 'real' THEN 'REAL'
         ELSE 'TEXT' END AS type,
       CASE WHEN is_nullable = 'NO' THEN 1 ELSE 0 END AS "notnull",
       CASE WHEN is_nullable = 'NO' THEN 1 ELSE 0 END AS required,
       column_default AS dflt_value,
       column_default AS fallback
     FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = '${table}'
    ORDER BY ordinal_position)`
    },
  )
}

/** The one query that reads sqlite_master: the list of tables in this database. */
function tableListSql(): string {
  return `SELECT tablename AS name FROM pg_tables
     WHERE schemaname = current_schema()
       AND tablename NOT LIKE 'sqlite\\_%'
       AND tablename NOT LIKE '\\_cf%'`
}

/**
 * `date(x, 'unixepoch')` and friends: the portal only formats a unix stamp as an
 * ISO string, which Postgres spells to_char(to_timestamp(...) at time zone 'UTC').
 */
function rewriteStrftime(sql: string): string {
  return sql.replace(
    /strftime\s*\(\s*'((?:[^']|'')*)'\s*,\s*([\s\S]+?)\s*,\s*'unixepoch'\s*\)/gi,
    (_match, format: string, value: string) =>
      `to_char(to_timestamp(${value}) AT TIME ZONE 'UTC', '${pgFormat(format.replace(/''/g, "'"))}')`,
  )
}

/** SQLite's GLOB against a digit test, the only pattern the portal uses. */
function rewriteGlob(sql: string): string {
  return sql.replace(/\bNOT\s+GLOB\s+'\*\[\^0-9\]\*'/gi, "!~ '[^0-9]'")
}

/**
 * SQLite's two-argument MAX/MIN are scalar; Postgres spells those GREATEST and
 * LEAST and only has the aggregates under MAX/MIN. The arity is decided by the
 * comma position, so `MAX(seq)` and `COALESCE(MAX(seq), 0)` stay aggregates.
 */
function rewriteScalarMaxMin(sql: string): string {
  let out = ''
  let index = 0
  while (index < sql.length) {
    const match = /^(MAX|MIN)\s*\(/i.exec(sql.slice(index))
    if (!match) {
      out += sql[index]
      index += 1
      continue
    }
    const open = index + match[0].length - 1
    let depth = 0
    let close = open
    let scalar = false
    for (; close < sql.length; close += 1) {
      const char = sql[close]
      if (char === '(') depth += 1
      else if (char === ')') {
        depth -= 1
        if (depth === 0) break
      } else if (char === ',' && depth === 1) scalar = true
    }
    if (scalar) out += `${match[1].toUpperCase() === 'MAX' ? 'GREATEST' : 'LEAST'}${sql.slice(open, close + 1)}`
    else out += sql.slice(index, close + 1)
    index = close + 1
  }
  return out
}

/**
 * GROUP_CONCAT(x, sep) is string_agg in Postgres, which also needs the value as
 * text: `group_concat(amount, ' + ')` would be a type error on an integer.
 */
function rewriteGroupConcat(sql: string): string {
  let out = ''
  let index = 0
  while (index < sql.length) {
    const match = /^GROUP_CONCAT\s*\(/i.exec(sql.slice(index))
    if (!match) {
      out += sql[index]
      index += 1
      continue
    }
    const open = index + match[0].length - 1
    let depth = 0
    let close = open
    let separator = -1
    let single = false
    let double = false
    for (; close < sql.length; close += 1) {
      const char = sql[close]
      if (single) {
        if (char === "'") single = false
        continue
      }
      if (double) {
        if (char === '"') double = false
        continue
      }
      if (char === "'") {
        single = true
        continue
      }
      if (char === '"') {
        double = true
        continue
      }
      if (char === '(') depth += 1
      else if (char === ')') {
        depth -= 1
        if (depth === 0) break
      } else if (char === ',' && depth === 1 && separator < 0) separator = close
    }
    const inner = sql.slice(open + 1, close)
    const split = separator < 0 ? -1 : separator - open - 1
    const value = (split < 0 ? inner : inner.slice(0, split)).trim()
    const glue = split < 0 ? "','" : inner.slice(split + 1).trim()
    out += `string_agg((${value})::text, ${glue})`
    index = close + 1
  }
  return out
}

/** `?` placeholders become `$1`, `$2`, … outside quoted text and comments. */
function replacePlaceholders(sql: string): string {
  let out = ''
  let position = 0
  let state: 'plain' | 'single' | 'double' | 'line' | 'block' = 'plain'
  for (let index = 0; index < sql.length; index += 1) {
    const char = sql[index]
    const next = sql[index + 1]
    if (state === 'plain') {
      if (char === "'") {
        state = 'single'
      } else if (char === '"') {
        state = 'double'
      } else if (char === '-' && next === '-') {
        state = 'line'
      } else if (char === '/' && next === '*') {
        state = 'block'
      } else if (char === '?') {
        position += 1
        out += `$${position}`
        continue
      }
      out += char
      continue
    }
    out += char
    if (state === 'single' && char === "'") {
      if (next === "'") {
        out += next
        index += 1
      } else state = 'plain'
    } else if (state === 'double' && char === '"') {
      if (next === '"') {
        out += next
        index += 1
      } else state = 'plain'
    } else if (state === 'line' && char === '\n') {
      state = 'plain'
    } else if (state === 'block' && char === '*' && next === '/') {
      out += next
      index += 1
      state = 'plain'
    }
  }
  return out
}

function withConflictClause(sql: string): string {
  return `${sql.replace(/[\s;]+$/, '')} ON CONFLICT DO NOTHING`
}

function refuse(sql: string, translated: string) {
  const leftovers: [RegExp, string][] = [
    [/\bstrftime\s*\(/i, 'strftime()'],
    [/\bGLOB\b/i, 'GLOB'],
    [/pragma_\w+/i, 'pragma_*'],
    [/\bsqlite_\w+/i, 'sqlite_*'],
    [/\bINSERT\s+OR\b/i, 'INSERT OR'],
    [/\bAUTOINCREMENT\b/i, 'AUTOINCREMENT'],
    [/\bCOLLATE\s+NOCASE\b/i, 'COLLATE NOCASE'],
  ]
  for (const [pattern, label] of leftovers) {
    if (pattern.test(translated))
      throw new Error(`Postgres translation left ${label} in: ${sql.replace(/\s+/g, ' ').slice(0, 200)}`)
  }
}

/** The Postgres form of one portal statement. */
export function toPostgres(sql: string): string {
  let out = sql
  const isCreateTable = /^\s*CREATE\s+TABLE/i.test(out)
  if (isCreateTable) {
    // SQLite's STRICT table marker and its REAL (8-byte) type have no direct
    // Postgres spelling: STRICT is dropped, REAL becomes double precision.
    out = out.replace(/\s+STRICT\s*$/i, '').replace(/\bREAL\b/gi, 'double precision')
  }
  // NOCASE only orders text case-insensitively; Postgres keeps its own collation.
  out = out.replace(/\s+COLLATE\s+NOCASE\b/gi, '')
  // SQLite lets a table be dropped while foreign keys point at it; Postgres
  // drops those constraints too, which is what the rebuild migrations expect.
  out = out.replace(/\bDROP\s+TABLE\s+(IF\s+EXISTS\s+)?("[^"]+"|\w+)(?!\s+CASCADE)/gi, (match) =>
    `${match} CASCADE`,
  )
  out = out.replace(/SELECT\s+name\s+FROM\s+sqlite_master[\s\S]*$/i, () => tableListSql())
  out = rewritePragma(out)
  out = rewriteStrftime(out)
  out = rewriteGlob(out)
  out = rewriteScalarMaxMin(out)
  out = rewriteGroupConcat(out)
  // substring takes the same three arguments as SQLite's substr.
  out = out.replace(/\bsubstr\s*\(/gi, 'substring(')
  // CAST(x AS REAL) has to keep SQLite's 8-byte width, or milliseconds lose
  // precision and every legacy order date lands in the wrong second.
  out = out.replace(/\bAS\s+REAL\b/gi, 'AS double precision')
  if (/\bINSERT\s+OR\s+IGNORE\s+INTO\b/i.test(out)) {
    out = withConflictClause(out.replace(/\bINSERT\s+OR\s+IGNORE\s+INTO\b/gi, 'INSERT INTO'))
  }
  out = replacePlaceholders(out)
  refuse(sql, out)
  return out
}
