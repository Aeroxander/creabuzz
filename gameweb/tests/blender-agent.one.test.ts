import { expect, test } from 'one/test'
import {
  extractBlenderCode,
  formatBlenderFeedback,
  splitAssistantMessage,
  trimConversation,
} from '../src/features/lab/blender/agent'
import {
  LLM_STORAGE_KEY,
  chatCompletionsUrl,
  clearLlmSettings,
  llmSettingsProblem,
  loadLlmSettings,
  requestChatCompletion,
  saveLlmSettings,
} from '../src/features/lab/blender/llm'
import type { LlmSettings } from '../src/features/lab/blender/llm'

function memoryStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    dump: () => Object.fromEntries(data),
  }
}

const settings: LlmSettings = {
  baseUrl: 'https://models.example/v1',
  model: 'test-model',
  apiKey: 'sk-browser-only',
  rememberKey: true,
}

test('Blender Lab completes base URLs and leaves full chat-completions URLs alone', () => {
  expect(chatCompletionsUrl('https://api.openai.com')).toBe('https://api.openai.com/v1/chat/completions')
  expect(chatCompletionsUrl('https://api.openai.com/v1/')).toBe('https://api.openai.com/v1/chat/completions')
  expect(chatCompletionsUrl('https://openrouter.ai/api/v1')).toBe('https://openrouter.ai/api/v1/chat/completions')
  expect(chatCompletionsUrl('http://localhost:11434')).toBe('http://localhost:11434/v1/chat/completions')
  expect(chatCompletionsUrl('https://models.example/custom/chat/completions')).toBe(
    'https://models.example/custom/chat/completions',
  )
  let rejected = false
  try {
    chatCompletionsUrl('ftp://models.example/v1')
  } catch {
    rejected = true
  }
  expect(rejected).toBe(true)
})

test('Blender Lab settings remember the URL and model, and only remember the key when asked', () => {
  const storage = memoryStorage()
  saveLlmSettings(settings, storage)
  expect(loadLlmSettings(storage)).toEqual(settings)
  expect(String(storage.dump()[LLM_STORAGE_KEY]).includes('sk-browser-only')).toBe(true)

  saveLlmSettings({ ...settings, rememberKey: false }, storage)
  const withoutKey = loadLlmSettings(storage)
  expect(withoutKey.rememberKey).toBe(false)
  expect(withoutKey.apiKey).toBe('')
  expect(withoutKey.model).toBe('test-model')
  expect(String(storage.dump()[LLM_STORAGE_KEY]).includes('sk-browser-only')).toBe(false)

  storage.setItem(LLM_STORAGE_KEY, '{not json')
  expect(loadLlmSettings(storage).baseUrl).toBe('')
  clearLlmSettings(storage)
  expect(storage.dump()[LLM_STORAGE_KEY]).toBe(undefined)
})

test('Blender Lab reports what is missing before sending a model request', () => {
  expect(String(llmSettingsProblem({ baseUrl: '', model: '', apiKey: '', rememberKey: true })).includes('model URL')).toBe(true)
  expect(String(llmSettingsProblem({ ...settings, model: '  ' })).includes('model name')).toBe(true)
  expect(llmSettingsProblem(settings)).toBe(null)
})

test('Blender Lab extracts python fences, joins multiple blocks and ignores sample JSON', () => {
  const reply = 'I will make a lantern.\n\n```python\nimport bpy\nprint("one")\n```\n\n```json\n{"note": "example"}\n```'
  expect(extractBlenderCode(reply)).toBe('import bpy\nprint("one")')
  expect(extractBlenderCode('```\nimport bpy\n```')).toBe('import bpy')
  expect(extractBlenderCode('```bash\nls\n```')).toBe(null)
  expect(extractBlenderCode('import bpy\nbpy.ops.mesh.primitive_cube_add()')).toBe(
    'import bpy\nbpy.ops.mesh.primitive_cube_add()',
  )
  const multiple = '```python\nimport bpy\n```\n```py\nprint("two")\n```'
  expect(extractBlenderCode(multiple)).toBe('import bpy\n\nprint("two")')
})

test('Blender Lab splits prose and code for display, including an unfinished fence', () => {
  const segments = splitAssistantMessage('Before\n```python\nimport bpy\n\nprint("x")\n```\nAfter')
  expect(segments).toEqual([
    { type: 'text', text: 'Before', language: '' },
    { type: 'code', text: 'import bpy\n\nprint("x")', language: 'python' },
    { type: 'text', text: 'After', language: '' },
  ])
  expect(splitAssistantMessage('```python\nimport bpy')).toEqual([
    { type: 'code', text: 'import bpy', language: 'python' },
  ])
})

test('Blender Lab tells the agent what happened, including failures and artifact sizes', () => {
  const ok = formatBlenderFeedback({
    step: 2,
    ok: true,
    stdout: 'MODEL_DONE',
    objects: [
      { name: 'Lantern_Post', kind: 'mesh' },
      { name: 'Lantern_Head', kind: 'mesh' },
      { name: 'ForgePreviewCamera', kind: 'camera' },
    ],
    glbBytes: 6708,
    blendBytes: 91013,
    previewBytes: 12892,
    durationMs: 2300,
  })
  expect(ok.includes('Blender run 2: success.')).toBe(true)
  expect(ok.includes('2 meshes (Lantern_Post, Lantern_Head), 1 other')).toBe(true)
  expect(ok.includes('GLB 6708 bytes')).toBe(true)
  expect(ok.includes('MODEL_DONE')).toBe(true)

  const failed = formatBlenderFeedback({
    step: 1,
    ok: false,
    stdout: '',
    error: 'Traceback (most recent call last):\nNameError: name "bpy" is not defined',
    objects: [],
  })
  expect(failed.includes('failed')).toBe(true)
  expect(failed.includes('NameError')).toBe(true)
  expect(failed.includes('Fix the error')).toBe(true)
})

test('Blender Lab sends the key only to the chosen endpoint and words provider failures', async () => {
  const calls: { input: string; init?: RequestInit }[] = []
  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ input: String(input), init })
    return new Response(JSON.stringify({ choices: [{ message: { content: 'A bright lantern.' } }] }), {
      headers: { 'content-type': 'application/json' },
      status: 200,
    })
  }) as typeof fetch
  const reply = await requestChatCompletion(
    settings,
    [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'make a lantern' },
    ],
    { fetchImpl: fakeFetch },
  )
  expect(reply).toBe('A bright lantern.')
  expect(calls.length).toBe(1)
  expect(calls[0]?.input).toBe('https://models.example/v1/chat/completions')
  const headers = calls[0]?.init?.headers as Record<string, string>
  expect(headers.Authorization).toBe('Bearer sk-browser-only')
  expect(String(calls[0]?.init?.body).includes('sk-browser-only')).toBe(false)

  const denied = (async () =>
    new Response(JSON.stringify({ error: { message: 'invalid api key' } }), {
      status: 401,
      statusText: 'Unauthorized',
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch
  let denial = ''
  try {
    await requestChatCompletion(settings, [{ role: 'user', content: 'hi' }], { fetchImpl: denied })
  } catch (error) {
    denial = error instanceof Error ? error.message : String(error)
  }
  expect(denial.includes('refused the API key')).toBe(true)
  expect(denial.includes('sk-browser-only')).toBe(false)

  const cors = (async () => {
    throw new TypeError('Failed to fetch')
  }) as typeof fetch
  let corsMessage = ''
  try {
    await requestChatCompletion(settings, [{ role: 'user', content: 'hi' }], { fetchImpl: cors })
  } catch (error) {
    corsMessage = error instanceof Error ? error.message : String(error)
  }
  expect(corsMessage.includes('CORS')).toBe(true)
})

test('Blender Lab keeps the newest complete conversation turns', () => {
  const messages = Array.from({ length: 10 }, (_, index) => ({
    role: index % 2 === 0 ? ('user' as const) : ('assistant' as const),
    content: String(index),
  }))
  const trimmed = trimConversation(messages, 3)
  expect(trimmed.map((message) => message.content)).toEqual(['8', '9'])
  const assistantFirst = [{ role: 'assistant' as const, content: 'a' }, ...messages]
  expect(trimConversation(assistantFirst, 3).map((message) => message.role)[0]).toBe('user')
})
