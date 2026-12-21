import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { WorkFile } from '../types'

const KEEP = 50
const SHOW = 10 // 펼쳤을 때 보이는 개수
const PEEK = 3 // 접었을 때 한 줄에 보이는 개수
// files: 이 세션 목록($.state, 새 세션은 빈 목록). all: 모든 세션 누적($.store에 보관)
const files = atom({ plugin: 'work-files', key: 'files' } as const, [], { shape: 'files-2' })
const all = atom({ plugin: 'work-files', key: 'all' } as const, [], { shape: 'all-1' })
const expanded = atom({ plugin: 'work-files', key: 'expanded' } as const, false)
const STORE_KEY = 'files2'

// 임시·설정 파일은 "작업 문서"가 아니므로 뺀다
const SKIP = /\\AppData\\Local\\Temp\\|[\\/]\.claude[\\/]/i

export function remember(list: WorkFile[], path: string, at: number): WorkFile[] {
  const key = path.toLowerCase()
  return [{ path, at }, ...list.filter(f => f.path.toLowerCase() !== key)].slice(0, KEEP)
}

const NOISE = /\\~\$|\\\.git\\|\\__pycache__\\/

// 설정한 업무 폴더 안에서 연 세션이면 업무 폴더 전체를, 아니면 세션 폴더만 본다
export function rootOf(cwd: string, workRoot: string) {
  const w = workRoot.replace(/[\\/]+$/, '')
  return w && (cwd + '\\').toLowerCase().startsWith(w.toLowerCase() + '\\') ? w : cwd
}

export type Row = { dm: string; path: string }

// es.exe -export-csv 출력(UTF-8): "D:\경로\파일",2026-12-21T15:27:52
export function parseEs(out: string): Row[] {
  return out.split(/\r?\n/).flatMap(line => {
    const m = /^"(.+)",(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)$/.exec(line.trim())
    return m?.[1] && m[2] ? [{ path: m[1], dm: m[2] }] : []
  })
}

export function changedSince(rows: Row[], baseline: string): string[] {
  return rows.filter(r => r.dm > baseline && !NOISE.test(r.path) && !SKIP.test(r.path)).map(r => r.path)
}

async function recent($: EngineInterface, es: string, root: string): Promise<Row[]> {
  if (!root) return []
  try {
    // 표준출력은 시스템 코드페이지(CP949)라 한글이 깨진다. CSV 내보내기는 UTF-8이라 파일로 받는다
    const dir = (await $.process.hookEnv()).CLAUDE_PLUGIN_DATA
    const out = `${dir}\\es-${await $.clock.now()}-${Math.random().toString(36).slice(2)}.csv`
    const r = await $.process.run([es, '-path', root, '/a-d', '-sort', 'dm', '-n', '30', '-dm', '-date-format', '1', '-export-csv', out], { timeoutMs: 5000 })
    if (r.exitCode !== 0) return []
    const text = await $.fs.read(out)
    await $.fs.remove(out)
    return parseEs(text)
  } catch {
    return [] // Everything이 꺼져 있으면 스크립트 산출물만 못 잡고 나머지는 그대로
  }
}

function split(path: string) {
  const i = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'))
  return { name: path.slice(i + 1), dir: path.slice(0, i) }
}

// explorer.exe는 파일이면 기본 프로그램(한글·엑셀 등)으로 연다. 성공해도 종료코드 1이라 결과는 보지 않는다
function open($: EngineInterface, path: string, inFolder: boolean) {
  return $.process.run(['explorer.exe', inFolder ? `/select,${path}` : path]).catch(() => $.ui.toast('열지 못했습니다'))
}

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

export const register: Register = (on, options) => {
  // Everything CLI(es.exe) 경로. PATH에 없으면 설정에서 지정한다
  const es = text(options.esPath) || 'es.exe'
  const workRoot = text(options.workRoot)
  let root = ''

  on('session.start', async ($, e, next) => {
    root = rootOf(e.cwd, workRoot)
    await $.command.register({ name: 'work-files', description: '작업 문서 목록 펼치기·접기' })
    await $.ui.close({ id: 'work-files' }).catch(() => undefined) // 이전 버전이 연 패널 탭 정리
    const saved = ((await $.store.get(STORE_KEY)) as WorkFile[] | undefined) ?? []
    await update($, all, () => saved)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'work-files' }, async $ => {
    const isOpen = await update($, expanded, x => !x)
    return { text: isOpen ? '작업 문서 목록을 펼쳤습니다.' : '작업 문서 목록을 접었습니다.' }
  })

  on('tool.call', async ($, e, next) => {
    // 스크립트·MCP(rhwp 등)는 어떤 파일을 쓸지 입력에 안 나오므로, 실행 전후로 업무 폴더의 최근 수정 파일을 비교한다
    const watch = e.tool === 'Bash' || e.tool === 'PowerShell' || e.tool.startsWith('mcp__')
    const baseline = watch ? (await recent($, es, root))[0]?.dm : undefined
    const ran = await next(e)
    if (ran.deny !== undefined || ran.isError === true) return ran

    const found: string[] = []
    if (e.tool === 'Write' || e.tool === 'Edit') found.push(e.file_path)
    if (e.tool === 'NotebookEdit') found.push(e.notebook_path)
    if (baseline) {
      await $.clock.sleep(300) // Everything 색인 반영 대기
      found.push(...changedSince(await recent($, es, root), baseline).reverse())
    }
    const paths = found.filter(p => !SKIP.test(p))
    if (paths.length > 0) {
      const now = await $.clock.now()
      const add = (l: WorkFile[]) => paths.reduce((acc, p) => remember(acc, p, now), l)
      await update($, files, add)
      // 다른 세션이 그사이 쓴 것을 덮지 않게 store의 최신본에 더한다
      const merged = add(((await $.store.get(STORE_KEY)) as WorkFile[] | undefined) ?? [])
      await $.store.set(STORE_KEY, merged)
      await update($, all, () => merged)
    }
    return ran
  }).catch(($, e, next) => next(e))

  // Ponytail 띠처럼 입력창 바로 위. 두 목록이 다 비면 아무것도 그리지 않는다
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const mine = await read($, files)
    const every = await read($, all)
    if (e.props.hasSurvey || (mine.length === 0 && every.length === 0)) return next(e)

    const isOpen = await read($, expanded)
    const toggle = () => update($, expanded, x => !x)
    const clear = async () => {
      await update($, files, () => [])
      await update($, all, () => [])
      await update($, expanded, () => false)
      await $.store.set(STORE_KEY, [])
    }
    const { Box, Text, Button } = $.ui.resolve(e)
    const width = e.props.bodyColumns

    if (!isOpen) {
      return (
        <Box flexDirection="row" alignItems="center" gap={2} width={width}>
          <Text color="suggestion">●</Text>
          <Text dimColor>작업 문서</Text>
          {mine.length === 0 && <Text dimColor>이 세션에서 만든 문서 없음</Text>}
          {mine.slice(0, PEEK).map((f, i) => (
            <Button key={`peek-${i}`} plain label={split(f.path).name} onPress={() => open($, f.path, false)} />
          ))}
          <Box flexGrow={1} />
          <Button key="toggle" plain label={`목록 ${mine.length}/${every.length}`} onPress={toggle} />
        </Box>
      )
    }

    const half = Math.max(20, Math.floor((width - 2) / 2))
    const column = (id: string, title: string, list: WorkFile[]) => (
      <Box key={`col-${id}`} flexDirection="column" gap={1} width={half}>
        <Text bold>
          {title} <Text dimColor>{list.length}</Text>
        </Text>
        {list.length === 0 && <Text dimColor>없음</Text>}
        {list.slice(0, SHOW).map((f, i) => {
          const { name, dir } = split(f.path)
          return (
            <Box key={`${id}-row-${i}`} flexDirection="column">
              <Box flexDirection="row" alignItems="center" gap={1}>
                <Button key={`${id}-open-${i}`} plain label={name} onPress={() => open($, f.path, false)} />
                <Box flexGrow={1} />
                <Button key={`${id}-dir-${i}`} plain dimColor label="폴더" onPress={() => open($, f.path, true)} />
              </Box>
              <Text dimColor wrap="truncate-end">{dir}</Text>
            </Box>
          )
        })}
      </Box>
    )

    return (
      <Box flexDirection="column" gap={1} width={width}>
        <Box flexDirection="row" alignItems="center" gap={2}>
          <Text color="suggestion">●</Text>
          <Text bold>작업 문서</Text>
          <Text dimColor>이름을 누르면 열립니다</Text>
          <Box flexGrow={1} />
          <Button key="clear" plain dimColor label="비우기" onPress={clear} />
          <Button key="toggle" plain label="접기" onPress={toggle} />
        </Box>
        <Box flexDirection="row" gap={2}>
          {column('mine', '이 세션', mine)}
          {column('all', '전체', every)}
        </Box>
      </Box>
    )
  }).catch(($, e, next) => next(e))
}
