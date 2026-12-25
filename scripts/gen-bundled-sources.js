// 把 sources/*.js 打包进 TS 模块，随 APK 一起分发。
// 手机端访问不到 GitHub raw（国内直连超时），所以外部音源不能只靠联网拉取。
const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const srcDir = path.join(root, 'sources')
const outFile = path.join(root, 'src', 'config', 'bundledSources.ts')

const files = fs.readdirSync(srcDir).filter(f => f.endsWith('.js')).sort()
const items = files.map(file => ({
  filename: file,
  script: fs.readFileSync(path.join(srcDir, file), 'utf8'),
}))

const content = `/* eslint-disable */
// 本文件由 scripts/gen-bundled-sources.js 自动生成，不要手改。
// 改音源请改 sources/*.js 后重新执行：node scripts/gen-bundled-sources.js
export interface BundledSource {
  filename: string
  script: string
}

export const BUNDLED_SOURCES: BundledSource[] = ${JSON.stringify(items, null, 2)}
`

fs.writeFileSync(outFile, content)
console.log('generated', path.relative(root, outFile), 'sources:', items.length, 'bytes:', content.length)
