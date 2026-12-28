import { expect, test } from 'one/test'
import { hrefFor } from '../compat/tanstack-router'

test('router shim fills path params and keeps query values', () => {
  expect(hrefFor('/g/$ref', { ref: 'creaton-fps-1' })).toBe('/g/creaton-fps-1')
  expect(hrefFor('/room/$id', { id: 'abc' }, { g: 'game', host: 'community-host' })).toBe(
    '/room/abc?g=game&host=community-host',
  )
  expect(hrefFor('/make', undefined, { ref: null, edit: '1' })).toBe('/make?edit=1')
})
