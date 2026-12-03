import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { FormField, FormFieldError } from '../../../protocol/api/config-form.ts'
import {
  activeWizardSteps,
  appendTags,
  coerceSelectOption,
  commitWizardEntry,
  deleteMapEntry,
  directErrorForPath,
  hasSubtreeErrors,
  pathKey,
  readKvEntries,
  readStringArray,
  removeKvEntry,
  removeTagAt,
  resolveControlKind,
  resolveFieldOptions,
  subtreeErrorsSignature,
  suggestWizardKey,
  summarizeStructuredEntry,
  toggleMultiSelectValue,
  upsertKvEntry,
  validateMapKey,
  validateWizardStep,
  visibleMapEntries,
} from '../src/lib/form-renderer.ts'

const here = path.dirname(fileURLToPath(import.meta.url))
const webRoot = path.resolve(here, '..')

const SOURCES_LIST_FIELD: FormField = {
  key: 'sources',
  type: 'list',
  label: '信息源',
  identity: 'id',
  removable: true,
  add: {
    label: '添加信息源',
    suggestKey: ['repo', 'run', 'url', 'kind'],
    defaults: { kind: 'git', every: '30m', domain: 'work' },
    steps: [
      { title: '哪一类', fields: ['kind'] },
      { title: '从哪里读', fields: ['repo', 'url', 'run', 'env', 'args'] },
      { title: '怎么读', fields: ['id', 'every', 'domain'] },
    ],
  },
  fields: [
    { key: 'enabled', type: 'bool', label: '启用', default: true },
    { key: 'id', type: 'text', label: '名字', required: true, createOnly: true, pattern: '^[a-z][a-z0-9_-]{1,31}$', patternHint: '小写字母开头，2-32 位' },
    {
      key: 'kind',
      type: 'select',
      label: '类型',
      required: true,
      createOnly: true,
      options: [
        { value: 'git', label: '代码仓库' },
        { value: 'fetch', label: '网页' },
        { value: 'feishu-mail', label: '飞书邮箱' },
        { value: 'command', label: '插件' },
      ],
    },
    { key: 'every', type: 'duration', label: '多久看一次', default: '30m' },
    { key: 'domain', type: 'select', label: '归到', default: 'work', options: [{ value: 'work', label: '工作' }, { value: 'personal', label: '私人' }] },
    { key: 'repo', type: 'picker', label: '仓库', optionsFrom: 'repos', showIf: { key: 'kind', in: ['git'] } },
    { key: 'url', type: 'text', label: '网址', pattern: '^https?://', patternHint: '要以 http:// 或 https:// 开头', showIf: { key: 'kind', in: ['fetch'] } },
    { key: 'run', type: 'picker', label: '插件', optionsFrom: 'plugins', showIf: { key: 'kind', in: ['command'] } },
    { key: 'env', type: 'multiselect', label: '给它的密钥', optionsFrom: 'plugin_secrets', showIf: { key: 'kind', in: ['command'] } },
    { key: 'args', type: 'kv', label: '插件参数', valueType: 'text', showIf: { key: 'kind', in: ['command'] } },
  ],
}

describe('FormFieldRenderer pure control & collection logic', () => {
  it('resolveControlKind never lets opts?.length hijack multiselect or tags into select', () => {
    const opts = [
      { value: 'reply', label: '要你回' },
      { value: 'decide', label: '要你拍板' },
    ]
    assert.equal(resolveControlKind({ type: 'multiselect' }, opts), 'multiselect')
    assert.equal(resolveControlKind({ type: 'tags' }, opts), 'tags')
    assert.equal(resolveControlKind({ type: 'kv' }, opts), 'kv')
    assert.equal(resolveControlKind({ type: 'bool' }, opts), 'bool')
    assert.equal(resolveControlKind({ type: 'segment' }, opts), 'segment')
    assert.equal(resolveControlKind({ type: 'select', open: true }, opts), 'open-select')
    assert.equal(resolveControlKind({ type: 'picker', open: true }, opts), 'open-select')
    assert.equal(resolveControlKind({ type: 'select' }, opts), 'select')
    assert.equal(resolveControlKind({ type: 'picker' }, undefined), 'text')
    assert.equal(resolveControlKind({ type: 'number' }, undefined), 'number')
  })

  it('resolveFieldOptions falls back to rootValues.endpoints when contextOptions.endpoints is empty', () => {
    const opts = resolveFieldOptions(
      { optionsFrom: 'endpoints' },
      { endpoints: [] },
      { endpoints: { main: { base_url: 'https://api.localhost' }, backup: { base_url: 'https://b.localhost' } } },
    )
    assert.deepEqual(opts, [
      { value: 'main', label: 'main' },
      { value: 'backup', label: 'backup' },
    ])
  })

  it('multiselect and tags helpers always return string[] arrays', () => {
    assert.deepEqual(readStringArray(undefined, ['reply']), ['reply'])
    const added = toggleMultiSelectValue(['reply'], 'decide')
    assert.deepEqual(added, ['reply', 'decide'])
    assert.deepEqual(toggleMultiSelectValue(added, 'reply'), ['decide'])

    const tags1 = appendTags(['OK'], 'Get，LGTM\nOK, ut@localhost')
    assert.deepEqual(tags1, ['OK', 'Get', 'LGTM', 'ut@localhost'])
    assert.deepEqual(removeTagAt(tags1, 'Get'), ['OK', 'LGTM', 'ut@localhost'])
  })

  it('coerceSelectOption preserves numeric enum values (e.g. weekday 0..6)', () => {
    const weekdays = [
      { value: 0, label: '周日' },
      { value: 1, label: '周一' },
      { value: 5, label: '周五' },
    ]
    assert.strictEqual(coerceSelectOption(weekdays, '0'), 0)
    assert.strictEqual(coerceSelectOption(weekdays, '5'), 5)
    assert.strictEqual(coerceSelectOption(weekdays, ''), undefined)
    assert.strictEqual(coerceSelectOption([{ value: 'work', label: '工作' }], 'work'), 'work')
  })

  it('kv helpers handle text and number values plus clean deletion', () => {
    const r1 = upsertKvEntry(undefined, 'mode', 'fast', 'text')
    assert.equal(r1.ok, true)
    if (r1.ok) assert.deepEqual(readKvEntries(r1.value), [['mode', 'fast']])

    const badNum = upsertKvEntry(undefined, 'chat_a', 'abc', 'number')
    assert.equal(badNum.ok, false)

    const okNum = upsertKvEntry(undefined, 'chat_a', '15', 'number')
    assert.equal(okNum.ok, true)
    if (okNum.ok) {
      assert.strictEqual(okNum.value.chat_a, 15)
      assert.strictEqual(removeKvEntry(okNum.value, 'chat_a'), undefined)
    }
  })
})

describe('Map key validation & AddWizard state machine', () => {
  it('validateMapKey rejects empty, reserved excludeKeys, duplicate keys, and pattern mismatches', () => {
    const field: Pick<FormField, 'keyField' | 'excludeKeys'> = {
      excludeKeys: ['owner'],
      keyField: {
        label: '标识',
        pattern: '^[a-z0-9][a-z0-9_-]*$',
        patternHint: '小写字母或数字开头',
      },
    }
    assert.equal(validateMapKey(field, '   ', {}).ok, false)
    assert.equal(validateMapKey(field, 'owner', {}).ok, false)
    assert.equal(validateMapKey(field, 'alice', { alice: {} }).ok, false)
    const badPat = validateMapKey(field, 'BAD KEY!', {})
    assert.equal(badPat.ok, false)
    if (!badPat.ok) assert.equal(badPat.error, '小写字母或数字开头')
    assert.deepEqual(validateMapKey(field, 'bob-1', { alice: {} }), { ok: true, key: 'bob-1' })
    // Tombstoned (null-deleted) key can be re-added cleanly
    assert.deepEqual(validateMapKey(field, 'alice', { alice: null }), { ok: true, key: 'alice' })
  })

  it('deleteMapEntry writes null sentinel (for hub mergeMap) and visibleMapEntries filters tombstones', () => {
    const initial = { endpoints: { main: { base_url: 'https://a.localhost' }, backup: { base_url: 'https://b.localhost' } } }
    const afterDel = deleteMapEntry(initial, ['endpoints'], 'backup') as {
      endpoints: Record<string, unknown>
    }
    assert.strictEqual(afterDel.endpoints.backup, null, 'deleted map key must hold null sentinel')
    assert.deepEqual(
      visibleMapEntries(afterDel.endpoints).map(([k]) => k),
      ['main'],
    )
    const epOpts = resolveFieldOptions({ optionsFrom: 'endpoints' }, {}, afterDel)
    assert.deepEqual(epOpts, [{ value: 'main', label: 'main' }])
  })

  it('activeWizardSteps skips empty step 2 when feishu-mail is selected in sources.yaml', () => {
    const gitSteps = activeWizardSteps(SOURCES_LIST_FIELD, { kind: 'git' })
    assert.deepEqual(gitSteps.map((s) => s.title), ['哪一类', '从哪里读', '怎么读'])

    const mailSteps = activeWizardSteps(SOURCES_LIST_FIELD, { kind: 'feishu-mail' })
    assert.deepEqual(mailSteps.map((s) => s.title), ['哪一类', '怎么读'])

    const cmdSteps = activeWizardSteps(SOURCES_LIST_FIELD, { kind: 'command' })
    assert.deepEqual(cmdSteps.map((s) => s.title), ['哪一类', '从哪里读', '怎么读'])
  })

  it('suggestWizardKey extracts readable unique ids from repo, URL, and kind', () => {
    assert.equal(suggestWizardKey(SOURCES_LIST_FIELD, { kind: 'feishu-mail' }, []), 'feishu-mail')
    assert.equal(suggestWizardKey(SOURCES_LIST_FIELD, { kind: 'feishu-mail' }, ['feishu-mail']), 'feishu-mail-2')
    assert.equal(
      suggestWizardKey(SOURCES_LIST_FIELD, { kind: 'fetch', url: 'https://docs.localhost/release-notes' }, []),
      'docs-localhost-release-notes',
    )
    assert.equal(
      suggestWizardKey(SOURCES_LIST_FIELD, { kind: 'git', repo: 'untread' }, ['untread']),
      'untread-2',
    )
  })

  it('validateWizardStep & commitWizardEntry enforce validation and strip hidden showIf fields', () => {
    const step3 = SOURCES_LIST_FIELD.add!.steps[2]!
    const dupErrs = validateWizardStep(SOURCES_LIST_FIELD, step3, { kind: 'git', id: 'main-repo' }, '', ['main-repo'])
    assert.match(dupErrs.id!, /已存在/)

    const badIdErrs = validateWizardStep(SOURCES_LIST_FIELD, step3, { kind: 'git', id: 'BAD' }, '', [])
    assert.equal(badIdErrs.id, '小写字母开头，2-32 位')

    const committed = commitWizardEntry(
      SOURCES_LIST_FIELD,
      [],
      { kind: 'feishu-mail', id: 'mail', repo: 'stale-repo', url: 'https://stale.localhost', every: '10m', domain: 'work' },
      '',
    )
    assert.equal(committed.entryKey, 'mail')
    const list = committed.nextValue as Record<string, unknown>[]
    assert.equal(list.length, 1)
    assert.equal(list[0]!.enabled, true)
    assert.equal('repo' in list[0]!, false)
    assert.equal('url' in list[0]!, false)
  })
})

describe('Field-level error matching & React.memo subtree signatures', () => {
  it('directErrorForPath and subtreeErrorsSignature match nested paths accurately', () => {
    const errors: FormFieldError[] = [
      { path: ['sources', 0, 'url'], label: '网址', message: '必须以 http:// 或 https:// 开头' },
      { path: ['feishu', 'reaction_ack', 'emojis'], label: '确认类表情', message: '至少一项' },
    ]
    assert.equal(pathKey(['sources', 0, 'url']), 'sources.0.url')
    assert.equal(directErrorForPath(errors, ['sources', 0, 'url']), '必须以 http:// 或 https:// 开头')
    assert.equal(directErrorForPath(errors, ['sources', 0]), null)
    assert.equal(
      subtreeErrorsSignature(errors, ['sources']),
      'sources.0.url:必须以 http:// 或 https:// 开头',
    )
    assert.equal(subtreeErrorsSignature(errors, ['exclude']), '')
    assert.equal(hasSubtreeErrors(errors, ['sources', 0]), true)
    assert.equal(hasSubtreeErrors(errors, ['sources', 1]), false)
  })

  it('summarizeStructuredEntry extracts concise secret-safe fragments for collapsed summary rows', () => {
    const parts = summarizeStructuredEntry(SOURCES_LIST_FIELD.fields, {
      enabled: false,
      id: 'news',
      kind: 'fetch',
      url: 'https://docs.localhost/release-notes',
      every: '30m',
      domain: 'work',
      api_key: 'should-never-appear',
    })
    assert.deepEqual(parts, ['已停用', '网页', '30m'])
    assert.equal(parts.some((p) => p.includes('should-never-appear')), false)
  })
})

describe('Static security, PD-02, testid, and zero-app-dependency guards', () => {
  const readModuleTree = (entryFile: string, subDir: string): string => {
    const parts = [readFileSync(path.join(webRoot, entryFile), 'utf8')]
    const dirPath = path.join(webRoot, subDir)
    for (const ent of readdirSync(dirPath, { withFileTypes: true })) {
      if (ent.isFile() && /\.(ts|tsx)$/.test(ent.name)) {
        parts.push(readFileSync(path.join(dirPath, ent.name), 'utf8'))
      }
    }
    return parts.join('\n')
  }

  const rendererSrc = readFileSync(path.join(webRoot, 'src/views/settings/system/FormFieldRenderer.tsx'), 'utf8')
  const connectorsSrc = readModuleTree('src/views/settings/ConnectorsPane.tsx', 'src/views/settings/connectors')
  const configSrc = readFileSync(path.join(webRoot, 'src/views/settings/system/ConfigPane.tsx'), 'utf8')
  const profileSrc = readFileSync(path.join(webRoot, 'src/views/settings/ProfilePane.tsx'), 'utf8')
  const libSrc = readFileSync(path.join(webRoot, 'src/lib/form-renderer.ts'), 'utf8')

  it('contains all required data-testid contracts across FormFieldRenderer, ConnectorsPane, and ConfigPane', () => {
    for (const token of [
      'ff-field-',
      'ff-error-',
      'ff-multiselect-',
      'ff-multiselect-opt-',
      'ff-tags-',
      'ff-tags-input-',
      'ff-tags-add-',
      'ff-tag-chip-',
      'ff-tag-remove-',
      'ff-kv-',
      'ff-kv-key-',
      'ff-kv-val-',
      'ff-kv-add-',
      'ff-map-',
      'ff-map-key-input-',
      'ff-map-add-',
      'ff-map-entry-',
      'ff-map-toggle-',
      'ff-map-toggle-all-',
      'ff-map-del-',
      'ff-list-',
      'ff-list-add-',
      'ff-list-item-',
      'ff-list-toggle-',
      'ff-list-toggle-all-',
      'ff-list-del-',
      'ff-wizard-',
      'ff-wizard-steps',
      'ff-wizard-key-input',
      'ff-wizard-prev',
      'ff-wizard-next',
      'ff-wizard-submit',
    ]) {
      assert.equal(rendererSrc.includes(token), true, `FormFieldRenderer.tsx missing ${token}`)
    }
    for (const token of [
      'connectors-sources-form',
      'sources-form-save',
      'sources-form-reset',
      'add-source-btn',
      'configure-feishu-btn',
      'manage-feishu-groups',
      'feishu-lark-detected-card',
      'feishu-observer-card',
    ]) {
      assert.equal(connectorsSrc.includes(token), true, `ConnectorsPane.tsx missing ${token}`)
    }
    for (const token of ['config-file-', 'config-save-btn', 'config-advanced-switch']) {
      assert.equal(configSrc.includes(token), true, `ConfigPane.tsx missing ${token}`)
    }
  })

  it('enforces zero dangerous HTML sinks and PD-02 naming discipline', () => {
    const forbidden = '\u4e3b\u4eba'
    for (const [name, src] of [
      ['FormFieldRenderer.tsx', rendererSrc],
      ['ConnectorsPane.tsx', connectorsSrc],
      ['ConfigPane.tsx', configSrc],
      ['ProfilePane.tsx', profileSrc],
      ['form-renderer.ts', libSrc],
    ] as const) {
      assert.equal(src.includes('dangerouslySetInnerHTML'), false, `${name} must not use dangerouslySetInnerHTML`)
      assert.equal(src.includes('.innerHTML'), false, `${name} must not touch .innerHTML`)
      assert.equal(src.includes(forbidden), false, `${name} violates PD-02 naming`)
    }
  })

  it('flattens group/map/list nesting (no card-inside-card) and keeps root font-size at 16px baseline', () => {
    // Only AddWizardModal's inner step body may use ut-card; FormFieldRendererImpl itself must never nest ut-card inside SettingsSection.
    const implIdx = rendererSrc.indexOf('function FormFieldRendererImpl')
    assert.ok(implIdx > 0)
    const implSrc = rendererSrc.slice(implIdx)
    assert.equal(implSrc.includes('ut-card'), false, 'FormFieldRendererImpl must not render nested ut-card containers')
    assert.ok(implSrc.includes('ff-group-toggle-'), 'FormFieldRendererImpl must support collapsible disclosure rows for sibling/heavy groups')

    const configPaneSrc = readFileSync(path.join(webRoot, 'src/views/settings/system/ConfigPane.tsx'), 'utf8')
    assert.ok(
      configPaneSrc.includes("visibleFields[0]!.type === 'group'"),
      'ConfigPane must pass hideHeader to unwrap single-group section wrappers',
    )

    const css = readFileSync(path.join(webRoot, 'src/styles/workbench.css'), 'utf8')
    assert.match(css, /:root\s*\{\s*font-size:\s*16px;/, 'workbench.css must keep root html font-size at 16px so Tailwind rem scale stays readable')
    assert.match(css, /:root\[data-font-size="comfortable"\]\s*\{\s*font-size:\s*17px;/, 'comfortable font-size must scale root rem globally')
  })

  it('guarantees zero reverse references to mobile app workspace across clients/web/src', () => {
    const walk = (dir: string): string[] => {
      const out: string[] = []
      for (const ent of readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, ent.name)
        if (ent.isDirectory()) out.push(...walk(p))
        else if (/\.(ts|tsx)$/.test(ent.name)) out.push(p)
      }
      return out
    }
    const forbiddenRe = new RegExp(
      `${['app', 'src'].join('/')}|${['@ut-clients', 'app'].join('/')}|\\.\\./${'app'}`,
    )
    for (const file of walk(path.join(webRoot, 'src'))) {
      const src = readFileSync(file, 'utf8')
      assert.equal(
        forbiddenRe.test(src),
        false,
        `${path.relative(webRoot, file)} must not reference mobile workspace`,
      )
    }
  })
})
