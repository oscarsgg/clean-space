import assert from 'node:assert/strict'
import test from 'node:test'
import { isForbidden, requiredRoles } from './route-access.mjs'

test('Admin and Supervisor share analysis routes', () => {
  for (const pathname of ['/analisis', '/supervisor/analisis']) {
    assert.equal(isForbidden(pathname, ['ADMINISTRADOR']), false)
    assert.equal(isForbidden(pathname, ['SUPERVISOR']), false)
  }
})

test('exclusive routes reject the other role', () => {
  assert.equal(isForbidden('/admin/personas', ['SUPERVISOR']), true)
  assert.equal(isForbidden('/supervisor/avisos', ['PERSONAL_AUTORIZADO']), true)
  assert.equal(isForbidden('/supervisor/avisos', ['ADMINISTRADOR']), false)
  assert.equal(isForbidden('/monitoreo/parametros', ['SUPERVISOR']), true)
})

test('shared operational routes and operator portal apply updated role policy', () => {
  assert.deepEqual(requiredRoles('/monitoreo/historico'), ['ADMINISTRADOR', 'SUPERVISOR'])
  assert.deepEqual(requiredRoles('/avisos'), ['ADMINISTRADOR', 'SUPERVISOR'])
  assert.deepEqual(requiredRoles('/app/supervisor'), ['ADMINISTRADOR', 'SUPERVISOR'])
  assert.deepEqual(requiredRoles('/acceso/cuarto-01'), null)
  assert.equal(isForbidden('/app/operador', ['PERSONAL_AUTORIZADO']), false)
  assert.equal(isForbidden('/app/operador', ['SUPERVISOR']), false)
  assert.equal(isForbidden('/app/operador', ['ADMINISTRADOR']), false)
})
