const { execFile } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { applies, javaExe } = require('./install.cjs')
const { split } = require('./launch.cjs')

const tidy = (name = '') => name.replace(/\((R|TM|C)\)/gi, '').replace(/\b(CPU|Processor|\d+-Core)\b|@.*|with Radeon.*/gi, '').replace(/\s+/g, ' ').trim()
const hardware = () => ({ cpu: tidy(os.cpus()[0]?.model), threads: os.availableParallelism(), total: os.totalmem() / 2 ** 30 })

const sizes = /^-X(ms|mx|mn)|ErgoHeapSizeLimit|RAMPercentage|\$\{/
const cleaner = /Use\w*GC$|:G1|ZGenerational|UnlockExperimentalVMOptions|MaxGCPauseMillis/
const g1 = ['-XX:+UnlockExperimentalVMOptions', '-XX:+UseG1GC', '-XX:G1NewSizePercent=20', '-XX:G1ReservePercent=20', '-XX:MaxGCPauseMillis=50', '-XX:G1HeapRegionSize=32M']
const zgc = ['-XX:+UseZGC', '-XX:+ZGenerational']
const zgcRuns = [{ action: 'allow', os: { name: 'osx' } }, { action: 'allow', os: { name: 'linux' } }, { action: 'allow', os: { name: 'windows', versionRange: { min: '10.0.17134' } } }]

function suggest(info, mods, pc = hardware()) {
  const weak = pc.threads < 4 || pc.total < 7
  const half = Math.max(2, Math.round(pc.total / 2))
  const memory = mods ? Math.min(half, mods > 150 ? 8 : mods > 50 ? 6 : 4) : Math.min(4, Math.max(2, Math.round(pc.total / 4)))
  const theirs = (info?.arguments?.['default-user-jvm'] ?? []).flatMap((a) => (typeof a === 'string' ? a : applies(a.rules) ? a.value : [])).filter((a) => !sizes.test(a))
  const clean = theirs.filter((a) => cleaner.test(a))
  const ours = info?.javaVersion?.majorVersion === 21 && pc.threads >= 8 && pc.total > 11 && applies(zgcRuns) ? zgc : g1
  const rest = theirs.filter((a) => !cleaner.test(a) && !(weak && a.includes('AlwaysPreTouch')))
  return { memory, groups: [clean.length && !weak ? clean : ours, ...rest.map((a) => [a])] }
}

const noise = /warning|could not create the java|occurred during init|fatal exception/i
function tryArgs(info, store, memory, args) {
  const java = path.join(store, 'java', info?.javaVersion?.component ?? 'jre-legacy', javaExe.replace('javaw.exe', 'java.exe'))
  if (!fs.existsSync(java)) return {}
  return new Promise((done) => {
    execFile(java, [`-Xmx${memory}G`, ...split(args), '-version'], { timeout: 15000, windowsHide: true }, (e, out, err) => {
      if (!e) return done({})
      done({ error: (err + '\n' + out).split(/\r?\n/).find((l) => l.trim() && !noise.test(l))?.slice(0, 200) ?? 'odd' })
    })
  })
}

module.exports = { hardware, suggest, tryArgs }
