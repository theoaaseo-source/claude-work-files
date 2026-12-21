import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { changedSince, parseEs, remember, rootOf } from './register'

const BAND = {
  plugin: 'work-files',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 12, bodyColumns: 100, scroll: { offset: 0, bodyRows: 12 }, view: {} },
} as const

type On = Parameters<TestBody>[1]

function engine(on: On, esReads: string[] = [], stored: unknown = undefined) {
  let call = 0
  let kept = stored
  on('command.register', () => ({ value: { command: 'work-files' } }))
  on('ui.close', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', () => ({ result: {} }))
  on('store.get', () => ({ value: kept }))
  on('store.set', (_, e) => {
    kept = e.value
    return { value: { isSet: true, version: 1 } }
  })
  on('clock.now', () => ({ value: 1 }))
  on('clock.sleep', () => ({ value: undefined }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_DATA: 'C:\\data' } }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('fs.remove', () => ({ value: undefined }))
  on('fs.read', () => ({ value: esReads[Math.min(call++, esReads.length - 1)] ?? '' }))
}

test('remember dedupes case-insensitively and puts newest first', () => {
  const c = remember(remember(remember([], 'D:\\x\\a.hwpx', 1), 'D:\\x\\b.md', 2), 'd:\\X\\A.hwpx', 3)
  expect(c.map(f => f.path)).toEqual(['d:\\X\\A.hwpx', 'D:\\x\\b.md'])
})

test('es csv parses and only files newer than the baseline count', () => {
  const rows = parseEs(
    'Filename,Date Modified\r\n' +
    '"D:\\Work\\a\\새보고서.hwpx",2026-12-21T15:30:01\r\n' +
    '"D:\\Work\\a\\~$새보고서.hwpx",2026-12-21T15:30:01\r\n' +
    '"D:\\Work\\a\\옛날.md",2026-12-21T15:27:52\r\n',
  )
  expect(rows.length).toBe(3)
  expect(changedSince(rows, '2026-12-21T15:27:52')).toEqual(['D:\\Work\\a\\새보고서.hwpx'])
  expect(rootOf('D:\\Work\\Team\\app', 'D:\\Work\\')).toBe('D:\\Work')
  expect(rootOf('D:\\Workshop\\x', 'D:\\Work')).toBe('D:\\Workshop\\x')
  expect(rootOf('D:\\AI\\x', '')).toBe('D:\\AI\\x')
})

test('no band while the list is empty', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: 'D:\\', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ key: 'toggle' })).toBe(undefined)
  await ui.unmount()
})

test('written and script-made files show in the band; temp files do not', { options: { workRoot: 'D:\\Work', esPath: 'C:\\tools\\es.exe' } }, async ($, on) => {
  const before = '"D:\\Work\\옛날.md",2026-12-21T15:00:00\r\n'
  engine(on, [before, '"D:\\Work\\결과보고_20261221.hwpx",2026-12-21T15:00:05\r\n' + before])
  await $.session.start({ cwd: 'D:\\Work\\Team', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'PowerShell', command: 'py make.py' })
  await $.tool.call({ tool: 'Write', file_path: 'D:\\Work\\보고서.md', content: 'x' })
  await $.tool.call({ tool: 'Write', file_path: 'C:\\Users\\u\\AppData\\Local\\Temp\\s.py', content: 'x' })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ key: 'peek-0' })).toBeDefined() // 보고서.md
    expect(await ui.find({ key: 'peek-1' })).toBeDefined() // 결과보고
    expect(await ui.find({ key: 'peek-2' })).toBe(undefined) // 옛날.md·임시 파일은 없음
    await ui.unmount()
  }
})

test('a new session shows only the stored list under 전체, none under 이 세션', async ($, on) => {
  engine(on, [], [{ path: 'D:\\Work\\지난주.hwpx', at: 1 }])
  await $.session.start({ cwd: 'D:\\', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ key: 'peek-0' })).toBe(undefined)
  await ui.press({ key: 'toggle' })
  expect(await ui.find({ key: 'all-open-0' })).toBeDefined()
  expect(await ui.find({ key: 'mine-open-0' })).toBe(undefined)
  await ui.unmount()
})
