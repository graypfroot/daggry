import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { isAuto, loadArt, loaderOf, loaders, nameMods, newest, releases, search, samples, type Hit, type Instance, type Loader, type Mod } from './data'
import { desktop, errors, paint, problems, reasons, sampleTune, steps, type Brought, type Found, type Progress, type Result, type Spec, type Tune, type Update } from './desktop'
import { accepts, importFile } from './import'
import { readPicture } from './picture'
import { flushSync } from 'react-dom'
import { startRail } from './rail'
import { startSky, type Mode } from './sky'

const items = ['Play', 'Mods', 'Worlds', 'Screenshots', 'Settings'] as const
type Item = (typeof items)[number]
type Finder = { kind: 'modpack' | 'mod' } | null

// yellow packs turned the whole sky into mud
const rgb = (n: number) => {
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255)
  const top = Math.max(...c, 0.01)
  const low = Math.min(...c)
  const want = Math.max((top - low) / top, 0.62)
  return c.map((v) => 0.72 * (1 - want * ((top - v) / Math.max(top - low, 0.01)))) as [number, number, number]
}
const plain: [number, number, number] = [0.22, 0.48, 0.42]

function Art({ name, src }: { name: string; src?: string }) {
  const [bad, setBad] = useState(false)
  useEffect(() => setBad(false), [src])
  const text = /^\d+(\.\d+)+/.exec(name)?.[0].slice(0, 7) ?? name[0] ?? ''
  return src && !bad ? <img src={src} alt="" draggable={false} onError={() => setBad(true)} /> : <span className="letter" style={{ '--of': text.length } as CSSProperties} aria-hidden="true">{text}</span>
}

function Switch({ label, on, toggle }: { label: string; on: boolean; toggle: () => void }) {
  return <button className="switch" role="switch" aria-checked={on} aria-label={label} onClick={toggle}><i /></button>
}

function Window({ title, close, children, wide }: { title: string; close: () => void; children: ReactNode; wide?: boolean }) {
  const box = useRef<HTMLDialogElement>(null)
  useEffect(() => { box.current?.showModal(); box.current?.querySelector<HTMLElement>('input[type=search]')?.focus() }, [])
  const closeIt = () => {
    const d = box.current
    if (!d || d.classList.contains('leaving')) return
    d.classList.add('leaving')
    setTimeout(close, 200)
  }
  return (
    <dialog ref={box} className={wide ? 'window wide' : 'window'} aria-label={title} onCancel={(e) => { e.preventDefault(); closeIt() }} onClick={(e) => e.target === e.currentTarget && closeIt()}>
      <div className="inside">
        <header><h2>{title}</h2><button className="icon" aria-label="Close" onClick={closeIt}><Glyph d="M5 5l10 10M15 5L5 15" /></button></header>
        {children}
      </div>
    </dialog>
  )
}

const Glyph = ({ d }: { d: string }) => <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d={d} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>

function SignIn({ done, first }: { done: (name: string) => void; first: Result }) {
  const [step, setStep] = useState('')
  const [result, setResult] = useState(first)
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => { button.current?.focus() }, [])
  useEffect(() => desktop?.onStep(setStep), [])

  const go = async (again: boolean) => {
    setResult(null)
    setStep(again ? 'xbox' : 'browser')
    const r = await (desktop ? (again ? desktop.restore() : desktop.signIn()) : pretend(setStep))
    setStep('')
    if (r && 'name' in r) done(r.name)
    else setResult(r)
  }

  const bad = result && 'error' in result ? result : null
  return (
    <section className="signin" aria-label="Sign in">
      <h1>Daggry</h1>
      <button ref={button} className="main" disabled={!!step} onClick={() => go(!!bad?.saved)}>{bad?.saved ? 'Try again' : 'Sign in with Microsoft'}</button>
      <p role="status">{step ? steps[step] : bad ? errors[bad.error] ?? errors.odd : ''}</p>
      {step && desktop && <button className="add" onClick={() => desktop?.cancel()}>Cancel</button>}
      {!step && bad?.saved && <button className="add" onClick={() => go(false)}>Use another account</button>}
    </section>
  )
}

async function pretend(step: (s: string) => void): Promise<Result> {
  if (!import.meta.env.DEV) return { error: 'odd' }
  await new Promise((r) => setTimeout(r, 1500))
  step('owns')
  await new Promise((r) => setTimeout(r, 1500))
  return new URLSearchParams(location.search).get('owns') === 'no' ? { error: 'notowned' } : { name: 'Player' }
}

const withIcons = (l: Found[]) => Promise.all(l.map(async ({ icon, ...f }) => ({ ...f, own: icon && await readPicture(new Blob([icon])).catch(() => undefined) })))

function ThisPC({ take }: { take: (f: Found) => void }) {
  const [list, setList] = useState<Found[] | null>(null)
  useEffect(() => { desktop?.find().then(withIcons).then(setList, () => setList([])) }, [])
  return (
    <>
      {list?.length === 0 && <p className="none">Nothing found</p>}
      <ul className="hits">{list?.map((f, n) => (
        <li key={f.key} style={{ '--n': Math.min(n, 12) } as CSSProperties}>
          <span className="art"><Art name={f.name} src={f.own?.src} /></span>
          <span className="what"><b>{f.name}</b><small>{f.from}, {f.loader === 'Vanilla' ? f.version : `${f.loader} ${f.version}`}</small></span>
          <button className="add" aria-label={`Copy ${f.name}`} onClick={() => take(f)}>Copy</button>
        </li>))}</ul>
      <button className="add folder" onClick={() => desktop?.findIn().then((l) => l && withIcons(l).then(setList))}>Choose folder</button>
    </>
  )
}

function Find({ kind, into, close, add, load, note, take }: { take: (f: Found) => void; kind: 'modpack' | 'mod'; into?: Instance; close: () => void; add: (i: Partial<Instance>, hit?: Hit) => void; load: (f: File) => void; note: string }) {
  const picker = useRef<HTMLInputElement>(null)
  const [tab, setTab] = useState<'Modpacks' | 'Vanilla' | 'This PC'>('Modpacks')
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<Hit[] | null>(null)
  const [versions, setVersions] = useState<string[]>([])
  const [failed, setFailed] = useState(false)
  const vanilla = kind === 'modpack' && tab === 'Vanilla'
  const pc = kind === 'modpack' && tab === 'This PC'

  useEffect(() => {
    if (pc) return
    const stop = new AbortController()
    setFailed(false)
    const timer = setTimeout(() => {
      const work = vanilla ? releases(stop.signal).then(setVersions) : search(kind, query, into, stop.signal).then(setHits)
      work.catch(() => stop.signal.aborted || setFailed(true))
    }, query ? 220 : 0)
    return () => { clearTimeout(timer); stop.abort() }
  }, [kind, query, vanilla, pc, into?.id])

  const had = new Set(into?.mods.map((m) => m.id))
  return (
    <Window title={kind === 'mod' ? 'Add mods' : 'New instance'} close={close} wide>
      <div className="tools">
        {kind === 'modpack' && <div className="tabs">{(desktop ? ['Modpacks', 'Vanilla', 'This PC'] as const : ['Modpacks', 'Vanilla'] as const).map((t) => <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>{t}</button>)}</div>}
        {!vanilla && !pc && <input type="search" aria-label="Search" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />}
        <button className="add import" onClick={() => picker.current?.click()}>Import</button>
        <input ref={picker} type="file" hidden accept={accepts} aria-label="Import" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) load(f) }} />
      </div>
      <p className="note" role="status">{note}</p>
      <div className="scroll">
        {pc ? <ThisPC take={take} /> : failed ? <p className="none" role="alert">Couldn't reach Modrinth</p>
          : vanilla ? <div className="versions">{versions.map((v) => <button key={v} onClick={() => add({ name: v, version: v, loader: 'Vanilla' })}>{v}</button>)}</div>
          : hits?.length === 0 ? <p className="none">No results</p>
          : <ul className="hits">{hits?.map((h, n) => (
              <li key={h.project_id} style={{ '--n': Math.min(n, 12) } as CSSProperties}>
                <span className="art"><Art name={h.title} src={h.icon_url} /></span>
                <span className="what"><b>{h.title}</b><small>{h.author}</small></span>
                <button className="add" disabled={had.has(h.project_id)} aria-label={`${had.has(h.project_id) ? 'Added' : 'Install'} ${h.title}`} onClick={() => add({ name: h.title, icon: h.icon_url, color: h.color ?? undefined, version: newest(h.versions), loader: loaderOf(h.categories) }, h)}>{had.has(h.project_id) ? 'Added' : 'Install'}</button>
              </li>))}</ul>}
      </div>
    </Window>
  )
}

const sizes = ['1280x720', '1600x900', '1920x1080', '2560x1440']

const wordsIn = (args: string): string[] => args.match(/(?:"[^"]*"|[^\s"])+/g) ?? []

function Settings({ now, change, busy, drop, copy }: { now: Instance; change: (c: Partial<Instance>) => void; busy: boolean; drop: () => void; copy: () => void }) {
  const picker = useRef<HTMLInputElement>(null)
  const chooser = useRef<HTMLButtonElement>(null)
  const [bad, setBad] = useState(false)
  const [versions, setVersions] = useState<string[]>([])
  useEffect(() => {
    const stop = new AbortController()
    releases(stop.signal).then(setVersions).catch(() => {})
    return () => stop.abort()
  }, [])

  const [full, setFull] = useState(() => saved('settings', 'simple') === 'advanced')
  const [tune, setTune] = useState<Tune | null>(null)
  const [wrong, setWrong] = useState('')
  const count = now.mods.filter((m) => m.on).length
  useEffect(() => {
    let gone = false
    const got = desktop ? desktop.tune(now.id, now.version) : Promise.resolve(sampleTune)
    got.then((t) => { if (!gone) setTune(t) }, () => {})
    return () => { gone = true }
  }, [now.id, now.version, count, busy])

  const auto = isAuto(now)
  const memory = auto && tune ? tune.memory : now.memory
  const args = auto ? tune?.groups.flat().join('\n') ?? '' : now.args ?? ''
  const installed = tune ? Math.ceil(tune.total / 2) * 2 : 0
  const own = (c: Partial<Instance>) => change({ auto: false, memory, args: args || undefined, ...c })
  const asked = useRef(0)
  const test = (a: string) => {
    const mine = ++asked.current
    desktop?.tryArgs(now.version, memory, a).then((r) => { if (mine === asked.current) setWrong(r.error ?? '') }, () => {})
  }
  useEffect(() => { if (full && !auto && args) test(args) }, [full, now.id, now.version])
  const has = (group: string[]) => { const w = wordsIn(args); return group.every((a) => w.includes(a)) }
  const flip = (group: string[]) => {
    const w = wordsIn(args)
    const next = (has(group) ? w.filter((a) => !group.includes(a)) : [...w, ...group.filter((a) => !w.includes(a))]).join('\n')
    own({ args: next || undefined })
    test(next)
  }

  const swap = (c: { version?: string; loader?: Loader }) => {
    const was = now.was ?? (now.ready ? { version: now.version, loader: now.loader, loaderVersion: now.loaderVersion } : undefined)
    const next = { version: now.version, loader: now.loader, ...c }
    const back = !!was && was.version === next.version && was.loader === next.loader
    change({ ...next, loaderVersion: back ? was.loaderVersion : undefined, ready: back, was: back ? undefined : was, problem: undefined })
  }

  return (
    <>
      <header><h2>Settings</h2><div className="tabs">{[false, true].map((v) => <button key={String(v)} aria-pressed={full === v} onClick={() => { setFull(v); save('settings', v ? 'advanced' : 'simple') }}>{v ? 'Advanced' : 'Simple'}</button>)}</div></header>
      <div className="fields">
        <div className="line"><span>Icon{bad && <small role="alert">Couldn't read that image</small>}</span>
          <span className="pick">
            <span className="art"><Art name={now.name} src={now.own?.src ?? now.icon} /></span>
            <button ref={chooser} className="add" aria-label="Choose icon" onClick={() => picker.current?.click()}>Choose</button>
            {now.own && <button className="add" aria-label="Remove icon" onClick={() => { chooser.current?.focus(); change({ own: undefined }) }}>Remove</button>}
          </span>
          <input ref={picker} type="file" hidden accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif" aria-label="Icon" onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) readPicture(f).then((own) => { setBad(false); change({ own }) }, () => setBad(true))
          }} />
        </div>
        <label>Name<input value={now.name} maxLength={60} onChange={(e) => change({ name: e.target.value })} /></label>
        <label>Version<select value={now.version} disabled={busy} onChange={(e) => swap({ version: e.target.value })}>{(versions.includes(now.version) ? versions : [now.version, ...versions]).map((v) => <option key={v}>{v}</option>)}</select></label>
        <label>Loader<select value={now.loader} disabled={busy} onChange={(e) => swap({ loader: e.target.value as Loader })}>{loaders.map((l) => <option key={l}>{l}</option>)}</select></label>
        <label>Window<select value={now.size ?? ''} onChange={(e) => change({ size: e.target.value || undefined })}><option value="">Default</option>{sizes.map((s) => <option key={s} value={s}>{s.replace('x', ' × ')}</option>)}<option value="full">Fullscreen</option></select></label>
        {full && tune && <div className="line">This PC<span className="spec">{tune.cpu}, {tune.threads} threads, {installed} GB</span></div>}
        <div className="line"><span>Automatic memory and Java{auto && tune && <small>{tune.memory} of {installed} GB</small>}</span><Switch label="Automatic memory and Java" on={auto} toggle={() => { asked.current++; setWrong(''); if (auto) own({}); else change({ auto: true, args: undefined }) }} /></div>
        {(full || !auto) && <label>Memory<span className="range"><input type="range" min={2} max={Math.max(memory, tune ? Math.floor(tune.total * 0.75) : 16)} value={memory} aria-valuetext={`${memory} GB`} onChange={(e) => own({ memory: +e.target.value })} /><output>{memory} GB</output></span></label>}
        {full && <>
          <label className="tall">Java arguments<textarea rows={Math.min(8, Math.max(3, args.split('\n').length))} value={args} maxLength={4000} spellCheck={false} aria-invalid={!!wrong} aria-describedby="wrong" onChange={(e) => { asked.current++; setWrong(''); own({ args: e.target.value || undefined }) }} onBlur={(e) => { if (e.target.value !== args || !auto) test(e.target.value) }} /></label>
          <p id="wrong" className="wrong" role="status">{wrong && `Java won't start: ${wrong === 'odd' ? 'something in there is off' : wrong}`}</p>
          <ul className="rows flags">{tune?.groups.map((g) => (
            <li key={g[0]}><span className="what"><b>{g.find((a) => /Use\w+GC$/.test(a)) ?? g[0]}</b><small>{reasons.find(([r]) => r.test(g.join(' ')))?.[1] ?? 'Mojang uses this one'}</small></span><Switch label={g.find((a) => /Use\w+GC$/.test(a)) ?? g[0]} on={has(g)} toggle={() => flip(g)} /></li>
          ))}</ul>
        </>}
        <div className="line does">
          {desktop && <button className="add" onClick={() => desktop?.folder(now.id)}>Open folder</button>}
          <button className="add" disabled={busy} onClick={copy}>Duplicate</button>
          <button className="add" onClick={drop}>Delete instance</button>
        </div>
      </div>
    </>
  )
}

function Panel({ item, now, change, find, drop, dropMod, copy, busy }: { copy: () => void; busy: boolean; drop: () => void; dropMod: (m: Mod) => void; item: Item; now: Instance; change: (c: Partial<Instance>) => void; find: () => void }) {
  if (item === 'Mods') return (
    <>
      <header><h2>Mods</h2>{now.loader !== 'Vanilla' && <button className="add" onClick={find}>Add mods</button>}</header>
      {now.mods.length ? <ul className="rows">{now.mods.map((m) => (
        <li key={m.id} className={m.on ? '' : 'off'}>
          <span className="art"><Art name={m.name} src={m.icon} /></span><b>{m.name}</b>
          <Switch label={m.name} on={m.on} toggle={async () => {
            const file = m.file && desktop ? await desktop.mod(now.id, m.file, !m.on).catch(() => null) : m.file
            if (file !== null) change({ mods: now.mods.map((o) => (o.id === m.id ? { ...o, on: !o.on, file } : o)) })
          }} />
          <button className="icon" aria-label={`Delete ${m.name}`} onClick={(e) => {
            const li = e.currentTarget.closest('li')!
            const next = (li.nextElementSibling ?? li.previousElementSibling)?.querySelector<HTMLElement>('.icon')
            next?.focus()
            dropMod(m)
          }}><Glyph d="M4 6h12M8 6V4h4v2M6 6l.7 10h6.6L14 6" /></button>
        </li>))}</ul> : <p className="none">No mods</p>}
    </>
  )
  if (item === 'Worlds') return (
    <>
      <header><h2>Worlds</h2></header>
      {now.worlds.length ? <ul className="rows">{now.worlds.map((w) => <li key={w.name}><span className="art"><Art name={w.name} /></span><b>{w.name}</b><small>{w.mode}</small></li>)}</ul> : <p className="none">No worlds</p>}
    </>
  )
  if (item === 'Screenshots') return (
    <>
      <header><h2>Screenshots</h2></header>
      {now.shots.length ? <div className="shots">{now.shots.map((s, n) => <a key={s} href={s} target="_blank" rel="noreferrer" aria-label={`Screenshot ${n + 1}`}><img src={s} alt="" loading="lazy" /></a>)}</div> : <p className="none">No screenshots</p>}
    </>
  )
  return <Settings now={now} change={change} busy={busy} drop={drop} copy={copy} />
}

const saved = (key: string, other: string) => { try { return localStorage.getItem(key) ?? other } catch { return other } }
const save = (key: string, value: string) => { try { localStorage.setItem(key, value) } catch { return } }

const nobody: Instance = { id: '', name: '', version: '', loader: 'Vanilla', mods: [], worlds: [], shots: [], memory: 4 }
const fake = !desktop

export function App() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLElement>(null)
  const sky = useRef<ReturnType<typeof startSky>>(null)
  const rail = useRef<ReturnType<typeof startRail>>(null)
  const [list, setList] = useState(fake ? samples : [])
  const [at, setAt] = useState(0)
  const [row, setRow] = useState(0)
  const [panel, setPanel] = useState<Item | null>(null)
  const [shown, setShown] = useState<Item>('Mods')
  const [finder, setFinder] = useState<Finder>(null)
  const [options, setOptions] = useState(false)
  const [update, setUpdate] = useState<Update>({ state: 'idle' })
  const [version, setVersion] = useState('')
  const [dropping, setDropping] = useState(false)
  const [owner, setOwner] = useState(() => (fake && import.meta.env.DEV ? saved('owner', '') : ''))
  const [first, setFirst] = useState<Result | undefined>(fake ? null : undefined)
  const [loaded, setLoaded] = useState(fake)
  const [note, setNote] = useState('')
  const [run, setRun] = useState<{ step: string; n: number } | null>(null)
  const [mode, setMode] = useState(() => saved('sky', 'auto') as Mode)
  const [motion, setMotion] = useState(() => saved('motion', matchMedia('(prefers-reduced-motion: reduce)').matches ? 'off' : 'on') === 'on')
  const [booting, setBooting] = useState(motion)

  const locked = !owner
  const [work, setWork] = useState<Record<string, Progress>>({})
  const working = useRef(work)
  working.current = work
  const extra = at >= list.length
  const now = list[Math.min(at, list.length - 1)] ?? nobody
  const busy = !!run
  const color = now.own ? now.own.color : now.color
  const job = work[now.id] ?? (now.progress === undefined ? undefined : { id: now.id, what: 'Installing', n: now.progress })

  useEffect(() => {
    sky.current = startSky(canvas.current!)
    rail.current = startRail(stage.current!)
    if (fake) loadArt(samples).then((fresh) => setList((l) => l.map((i) => fresh.find((f) => f.id === i.id) ?? i))).catch(() => {})
    return () => { sky.current?.stop(); rail.current?.stop() }
  }, [])

  useEffect(() => {
    if (!desktop) return
    desktop.accent().then(paint)
    desktop.load().then((l) => { setList(l); setLoaded(true) })
    desktop.restore().then((r) => { if (r && 'name' in r) setOwner(r.name); setFirst(r) }, () => setFirst(null))
    desktop.updateState().then((u) => { setUpdate(u); setVersion(u.now) })
    const off = [desktop.onUpdate(setUpdate), desktop.onAccent(paint), desktop.onProgress((p) => { setWork((w) => (w[p.id] ? { ...w, [p.id]: p } : w)); setRun((r) => (r && p.what === 'Checking files' && r.step !== 'Running' ? { step: p.n < 1 ? p.what : 'Starting', n: p.n } : r)) }),
      desktop.onClosed((c) => { setRun(null); seen(c.id, c); if (c.bad) patch(c.id, { problem: 'The game crashed' }) })]
    return () => off.forEach((f) => f())
  }, [])

  useEffect(() => {
    if (!desktop || !loaded) return
    const timer = setTimeout(() => desktop!.save(list.filter((i) => working.current[i.id]?.what !== 'Copying')).catch(() => setNote("Couldn't save")), 300)
    return () => clearTimeout(timer)
  }, [list, loaded])

  useEffect(() => {
    if (!booting) return
    const timer = setTimeout(() => setBooting(false), 2300)
    const skip = () => setBooting(false)
    addEventListener('keydown', skip)
    addEventListener('pointerdown', skip)
    return () => { clearTimeout(timer); removeEventListener('keydown', skip); removeEventListener('pointerdown', skip) }
  }, [booting])

  useEffect(() => { rail.current?.to(at); sky.current?.tint(extra || color === undefined ? plain : rgb(color)) }, [at, extra, color])
  useEffect(() => { rail.current?.open(!!panel) }, [panel])
  useEffect(() => { rail.current?.go(busy); sky.current?.go(busy ? 1 : 0) }, [busy])
  useEffect(() => { sky.current?.mode(mode); save('sky', mode) }, [mode])
  useEffect(() => {
    sky.current?.still(!motion)
    rail.current?.still(!motion)
    document.documentElement.classList.toggle('still', !motion)
    save('motion', motion ? 'on' : 'off')
  }, [motion])

  useEffect(() => {
    if (!fake || !run || run.step === 'Running') return
    const timer = setTimeout(() => {
      const n = Math.min(1, run.n + 0.008 + Math.random() * 0.02)
      setRun({ n, step: n < 0.55 ? 'Checking files' : n < 1 ? 'Starting' : 'Running' })
    }, 60)
    return () => clearTimeout(timer)
  }, [run])

  const loading = list.some((i) => i.progress !== undefined)
  useEffect(() => {
    if (!loading) return
    const timer = setInterval(() => setList((l) => l.map((i) => {
      if (i.progress === undefined) return i
      const n = i.progress + 0.02 + Math.random() * 0.05
      return { ...i, progress: n >= 1 ? undefined : n }
    })), 90)
    return () => clearInterval(timer)
  }, [loading])

  const change = useCallback((c: Partial<Instance>) => setList((l) => l.map((i) => (i.id === now.id ? { ...i, ...c } : i))), [now.id])

  const patch = (id: string, c: Partial<Instance>) => setList((l) => l.map((i) => (i.id === id ? { ...i, ...c } : i)))
  const start = (id: string, what: string) => { patch(id, { problem: undefined }); setWork((w) => ({ ...w, [id]: { id, what, n: 0 } })) }
  const finish = (id: string, error?: string) => {
    setWork(({ [id]: _, ...rest }) => rest)
    if (error && error !== 'stopped' && error !== 'locked') patch(id, { problem: problems[error] ?? problems.odd })
  }

  const spec = (i: Instance): Spec => ({ version: i.version, loader: i.loader, loaderVersion: i.loaderVersion, memory: i.memory, auto: isAuto(i), size: i.size, args: i.args, pack: i.pack, mods: i.wants })
  const seen = async (id: string, r: Brought) => patch(id, {
    worlds: r.worlds.map((name) => ({ name, mode: '' })),
    shots: r.shots.map((s) => `shot://${id}/${encodeURIComponent(s)}`),
    mods: await nameMods(r.mods),
  })

  const install = async (i: Instance, bytes?: Uint8Array) => {
    start(i.id, 'Installing')
    const r = await desktop!.setup(i.id, spec(i), bytes)
    if (!('mods' in r)) return finish(i.id, r.error)
    await seen(i.id, r)
    patch(i.id, { version: r.version, loader: r.loader, loaderVersion: r.loaderVersion, ...(r.error ? {} : { ready: true, was: undefined, pack: undefined, wants: undefined }), ...(r.skipped ? { problem: `${r.skipped} mods don't support ${r.version}` } : {}) })
    finish(i.id, r.error)
  }

  const addMods = async (i: Instance, ids: string[]) => {
    start(i.id, 'Adding mods')
    const r = await desktop!.addMods(i.id, spec(i), ids)
    finish(i.id)
    if (!('mods' in r)) return setNote(r.error === 'stopped' ? '' : problems[r.error] ?? problems.odd)
    await seen(i.id, r)
    setNote(r.skipped ? `${r.skipped} not available for ${i.version}` : 'Added')
  }

  const play = async (i: Instance) => {
    patch(i.id, { problem: undefined })
    setPanel(null)
    setRun({ step: 'Checking files', n: 0 })
    const r = await desktop!.play(i.id, spec(i))
    if (!r.error) return setRun({ step: 'Running', n: 1 })
    setRun(null)
    if (r.error === 'locked' || r.error === 'notowned' || r.error === 'expired') { setFirst({ error: r.error }); setOwner('') }
    else finish(i.id, r.error)
  }

  const drop = async (i: Instance) => {
    setDropping(false)
    const r = desktop ? await desktop.remove(i.id) : {}
    if (r.error) return patch(i.id, { problem: problems[r.error] ?? problems.odd })
    setPanel(null)
    setRow(0)
    setList((l) => l.filter((o) => o.id !== i.id))
    setAt((n) => Math.max(0, Math.min(n, list.length - 2)))
    requestAnimationFrame(() => menu.current?.querySelector<HTMLElement>('button:enabled')?.focus())
  }

  const dropMod = async (m: Mod) => {
    const r = desktop && m.file ? await desktop.removeMod(now.id, m.file) : {}
    if (r.error) return setNote(problems[r.error] ?? problems.odd)
    setList((l) => l.map((i) => (i.id === now.id ? { ...i, mods: i.mods.filter((o) => o !== m && o.id !== m.id) } : i)))
  }

  const halt = () => {
    if (!desktop) return setRun(null)
    if (run?.step === 'Running') desktop.quit()
    else desktop.stop(now.id)
  }

  const take = async (f: Found) => {
    const fresh: Instance = { id: crypto.randomUUID(), name: f.name, version: f.version, loader: f.loader, loaderVersion: f.loaderVersion, own: f.own, mods: [], worlds: [], shots: [], memory: 4 }
    show(fresh)
    start(fresh.id, 'Copying')
    const r = await desktop!.bring(fresh.id, f.key)
    if ('error' in r) {
      finish(fresh.id)
      setList((l) => l.filter((i) => i.id !== fresh.id))
      setNote(r.error === 'stopped' ? '' : `${f.name}: ${problems[r.error] ?? problems.odd}`)
      if (r.error !== 'stopped') setFinder({ kind: 'modpack' })
      return
    }
    await seen(fresh.id, r)
    await install(fresh)
  }

  const copy = async (i: Instance) => {
    const fresh: Instance = { ...i, id: crypto.randomUUID(), name: `${i.name} copy`.slice(0, 60), problem: undefined }
    show(fresh)
    if (!desktop) return
    start(fresh.id, 'Copying')
    const r = await desktop.copy(fresh.id, i.id)
    if (!('error' in r)) { await seen(fresh.id, r); return finish(fresh.id) }
    finish(fresh.id)
    setList((l) => l.filter((o) => o.id !== fresh.id))
    setAt(list.indexOf(i))
    if (r.error !== 'stopped') patch(i.id, { problem: problems[r.error] ?? problems.odd })
  }

  const goTo = (i: number) => setAt(Math.max(0, Math.min(list.length, i)))
  const clickRow = (n: number) => {
    if (locked) return
    setRow(n)
    if (extra) return setFinder({ kind: 'modpack' })
    const item = items[n]
    if (item === 'Play') {
      if (!fake) { if (!job) now.ready ? play(now) : install(now) }
      else if (now.progress === undefined) { setPanel(null); setRun({ step: 'Checking files', n: 0 }) }
    } else if (panel === item) setPanel(null)
    else { setShown(item); setPanel(item) }
  }

  const keys = useRef((_: KeyboardEvent) => {})
  keys.current = (e) => {
    if (locked || booting || dropping || finder || options || e.altKey || e.ctrlKey || e.metaKey) return
    if (e.key === 'Escape') { if (run) halt(); else setPanel(null); return }
    const el = e.target as HTMLElement
    if (run || el.closest('.panel') || el.matches('input, select')) return
    if (e.key === 'Enter' && el === document.body) return clickRow(row)
    const side = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
    const down = { ArrowUp: -1, ArrowDown: 1 }[e.key]
    if (!side && !down) return
    e.preventDefault()
    const next = down ? Math.max(0, Math.min(items.length - 1, row + down)) : row
    flushSync(() => {
      if (side) { goTo(at + side); if (at + side >= list.length) setPanel(null) }
      setRow(next)
    })
    ;(menu.current?.querySelector<HTMLElement>(`[data-row="${next}"]:enabled`) ?? menu.current?.querySelector<HTMLElement>('button:enabled'))?.focus()
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keys.current(e)
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  const wheel = useRef(0)
  const onWheelRow = (e: React.WheelEvent) => {
    if (locked || run || panel || e.timeStamp - wheel.current < 170) return
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
    if (Math.abs(d) < 8) return
    wheel.current = e.timeStamp
    goTo(at + Math.sign(d))
  }

  const signIn = (name: string) => { if (fake) save('owner', name); setOwner(name) }
  const signOut = () => { desktop?.signOut(); setOptions(false); setPanel(null); setFirst(null); signIn('') }

  const load = async (file: File) => {
    if (locked) return
    setNote('Reading ' + file.name)
    try {
      const { instance, missing } = await importFile(file)
      if (missing && !instance.mods.length) return setNote("CurseForge packs can't be imported yet")
      if (finder?.kind === 'mod') {
        const had = new Set(now.mods.map((m) => m.id))
        const fresh = instance.mods.filter((m) => !had.has(m.id))
        if (desktop) return void addMods(now, fresh.filter((m) => m.icon !== undefined || !m.id.includes('/')).map((m) => m.id))
        change({ mods: [...fresh, ...now.mods] })
        setNote(`${fresh.length} added` + (missing ? `, ${missing} not found` : ''))
        return
      }
      const pack = /\.(mrpack|zip)$/i.test(file.name)
      add(desktop && !pack ? { ...instance, wants: instance.mods.map((m) => m.id) } : instance, undefined, desktop && pack ? new Uint8Array(await file.arrayBuffer()) : undefined)
      if (missing) { setShown('Mods'); setPanel('Mods'); setNote(`${missing} not found`) }
    } catch {
      setNote(`Couldn't import ${file.name}`)
    }
  }

  const add = (i: Partial<Instance>, hit?: Hit, bytes?: Uint8Array) => {
    if (locked) return
    if (finder?.kind === 'mod' && hit) {
      if (desktop) return void addMods(now, [hit.project_id])
      if (!now.mods.some((m) => m.id === hit.project_id)) change({ mods: [{ id: hit.project_id, name: hit.title, icon: hit.icon_url, on: true }, ...now.mods] })
      return
    }
    const fresh: Instance = { id: crypto.randomUUID(), name: '', version: '', loader: 'Vanilla', mods: [], worlds: [], shots: [], memory: 4, ...i, progress: fake ? 0 : undefined }
    if (desktop && hit) fresh.pack = hit.project_id
    if (desktop) fresh.mods = []
    show(fresh)
    if (desktop) install(fresh, bytes)
  }

  const show = (fresh: Instance) => {
    setList((l) => [...l, fresh])
    setFinder(null)
    setNote('')
    setPanel(null)
    setRow(0)
    setAt(list.length)
  }

  const tiles = useMemo(() => list.map((i, n) => (
    <button key={i.id} data-tile className="tile" tabIndex={-1} aria-label={i.name} aria-current={n === at} disabled={busy} onClick={() => setAt(n)} onDoubleClick={() => clickRow(0)}>
      <Art name={i.name} src={i.own?.src ?? i.icon} />
      {(work[i.id] || i.progress !== undefined) && <span className="ring" style={{ '--p': work[i.id]?.n ?? i.progress } as CSSProperties} />}
    </button>
  )), [list, at, busy, work])

  return (
    <main data-desktop={fake ? undefined : navigator.platform.startsWith('Mac') ? 'mac' : 'win'} className={[booting && 'booting', locked && 'locked', run && 'running', panel && 'paneled'].filter(Boolean).join(' ')}>
      <canvas ref={canvas} className="sky" aria-hidden="true" />
      {!fake && <div className="drag" />}
      {!booting && !run && !Object.keys(work).length && (update.state === 'ready' || update.state === 'available') && <button className="add update" onClick={() => desktop?.update()}>{update.state === 'ready' ? `Restart for ${update.version}` : `Get ${update.version}`}</button>}
      <p className="boot" aria-hidden="true">Daggry</p>
      {locked && !booting && first !== undefined && <SignIn done={signIn} first={first} />}
      <div ref={stage} className="stage" inert={locked} onWheel={onWheelRow}>
        <div className="corner" inert={busy}>
          <button className="icon" aria-label="Options" onClick={() => setOptions(true)}><Glyph d="M3 6h8M15 6h2M3 14h2M9 14h8M13 4v4M7 12v4" /></button>
        </div>
        <div className="rail">
          {tiles}
          <button data-tile className="tile new" tabIndex={-1} aria-label="New instance" disabled={busy} onClick={() => (extra ? setFinder({ kind: 'modpack' }) : setAt(list.length))}><Glyph d="M10 4v12M4 10h12" /></button>
        </div>

        <section className="under" inert={busy} aria-label={extra ? 'New instance' : now.name}>
          <div key={extra ? 'new' : now.id} className="title" aria-live="polite">
            <h2>{extra ? 'New instance' : now.name}</h2>
            {!extra && <p>{now.loader !== 'Vanilla' ? `${now.loader} ${now.version}` : now.name === now.version ? 'Vanilla' : now.version}</p>}
            {!extra && now.problem && <p role="alert">{now.problem}</p>}
          </div>
          <nav ref={menu} aria-label="Instance" style={{ '--row': extra ? 0 : row } as CSSProperties}>
            <i className="glide" aria-hidden="true">{!extra && job && <b style={{ transform: `scaleX(${job.n})` }} />}</i>
            {!extra && work[now.id] && <button className="icon halt" aria-label="Stop" onClick={() => desktop?.stop(now.id)}><Glyph d="M5 5l10 10M15 5L5 15" /></button>}
            {extra ? <button className="on" onClick={() => setFinder({ kind: 'modpack' })}>Create</button>
              : items.map((name, n) => (
                <button key={name} data-row={n} className={n === row ? 'on' : ''} aria-expanded={n ? panel === name : undefined} disabled={n === 0 && !!job} onFocus={() => setRow(n)} onClick={() => clickRow(n)}>
                  {n === 0 && job ? `${job.what} ${Math.round(job.n * 100)}%` : n === 0 && !fake && !now.ready ? 'Install' : name}
                </button>))}
          </nav>
        </section>

        <section className="panel" inert={!panel || busy} aria-label={shown}>
          <div key={shown + now.id} className="page">{shown === 'Mods' && !finder && note && <p className="note" role="status">{note}</p>}<Panel item={shown} now={now} change={change} busy={!!job} copy={() => copy(now)} drop={() => setDropping(true)} dropMod={dropMod} find={() => { setNote(''); setFinder({ kind: 'mod' }) }} /></div>
        </section>

        <section className="launch" inert={!busy} aria-label="Launch">
          <h2>{now.name}</h2>
          <div className="bar" role="progressbar" aria-label={run?.step ?? 'Launch'} aria-valuenow={Math.round((run?.n ?? 0) * 100)}><i style={{ transform: `scaleX(${run?.n ?? 0})` }} /></div>
          <p role="status">{run?.step ?? ''}</p>
          <button className="add" onClick={halt}>{run?.step === 'Running' ? 'Stop' : 'Cancel'}</button>
        </section>
      </div>

      {finder && <Find kind={finder.kind} into={finder.kind === 'mod' ? now : undefined} close={() => { setFinder(null); setNote('') }} add={add} load={load} note={note} take={take} />}
      {dropping && (
        <Window title={`Delete ${now.name}?`} close={() => setDropping(false)}>
          <p>Goes to the {navigator.platform.startsWith('Win') ? 'Recycle Bin' : 'trash'}, worlds too.</p>
          <div className="choose"><button className="add" onClick={() => setDropping(false)}>Cancel</button><button className="add bad" onClick={() => drop(now)}>Delete</button></div>
        </Window>
      )}
      {options && (
        <Window title="Options" close={() => setOptions(false)}>
          <div className="fields">
            <label>Sky<select value={mode} onChange={(e) => setMode(e.target.value as Mode)}><option value="auto">Time of day</option><option value="dawn">Dawn</option><option value="day">Day</option><option value="dusk">Dusk</option><option value="night">Night</option></select></label>
            <div className="line">{owner}<button className="add" onClick={signOut}>Sign out</button></div>
            <div className="line">Animations<Switch label="Animations" on={motion} toggle={() => setMotion(!motion)} /></div>
            {desktop && <div className="line"><span>Daggry {version}<small role="status">{{ idle: '', checking: 'Checking', current: 'Up to date', failed: "Couldn't check", available: `${update.version} is out`, downloading: `Downloading ${update.version} ${Math.round((update.n ?? 0) * 100)}%`, ready: `${update.version} is ready` }[update.state]}</small></span><button className="add" disabled={['checking', 'downloading', 'ready'].includes(update.state)} onClick={() => desktop?.checkUpdate()}>Check for updates</button></div>}
            <p className="legal">Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.</p>
          </div>
        </Window>
      )}
    </main>
  )
}
