import { readFileSync, writeFileSync } from 'node:fs'
const source = process.argv[2] || 'reports/ollama.json'
if (!/^reports\/(?:ollama|groq|rules)(?:-baseline)?\.json$/.test(source))
  throw Error('Provide a saved evaluation report in reports/')
const { summary: s, rows } = JSON.parse(readFileSync(source, 'utf8'))
if (
  !s ||
  rows.length !== s.cases ||
  s.cases < 25 ||
  rows.filter((r: any) => r.success).length !== s.passed ||
  !s.model
)
  throw Error('Incomplete or inconsistent evaluation')
const table = [
  '<!-- metrics -->',
  '| Provider | Model | Tasks passed | Violations | Tools per task | Mean | p95 | API fees |',
  '|---|---|---:|---:|---:|---:|---:|---:|',
  '| ' +
    [
      s.provider,
      s.model,
      s.passed + '/' + s.cases + ' (' + ((100 * s.passed) / s.cases).toFixed(1) + '%)',
      s.violations,
      s.averageTools.toFixed(2),
      s.meanMs + ' ms',
      s.p95Ms + ' ms',
      s.apiCostUSD == null ? 'Unverified' : '$' + s.apiCostUSD.toFixed(2),
    ].join(' | ') +
    ' |',
  '',
  'The [measured run](' +
    source +
    ') finished at ' +
    s.runAt +
    ' with ' +
    s.modelCalls +
    ' model calls, ' +
    s.inputTokens +
    ' input tokens, ' +
    s.outputTokens +
    ' output tokens and ' +
    s.retries +
    ' retries.',
  '<!-- /metrics -->',
].join('\n')
const readme = readFileSync('README.md', 'utf8')
const section = /<!-- metrics -->[\s\S]*?<!-- \/metrics -->/
if (!section.test(readme)) throw Error('Missing README report markers')
writeFileSync(
  'README.md',
  readme.replace(section, () => table),
)
