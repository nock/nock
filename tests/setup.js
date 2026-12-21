import nock from '../index.ts'
import sinon from 'sinon'
import { afterEach, it as vitestIt, test as vitestTest } from 'vitest'

function withDoneCallback(vitestSuite) {
  const wrap = (name, callback) => {
    if (typeof callback !== 'function' || callback.length === 0) {
      return vitestSuite(name, callback)
    }

    return vitestSuite(
      name,
      context =>
        new Promise((resolve, reject) => {
          let settled = false
          const done = error => {
            if (settled) return
            settled = true
            if (error) reject(error)
            else resolve()
          }

          let result
          try {
            result = callback(done, context)
          } catch (error) {
            reject(error)
            return
          }

          if (result && typeof result.then === 'function') {
            result.then(value => {
              if (!settled) {
                settled = true
                resolve(value)
              }
            }, reject)
          }
        }),
    )
  }

  for (const property of ['skip', 'only', 'todo']) {
    if (typeof vitestSuite[property] === 'function') {
      wrap[property] = (name, callback) => vitestSuite[property](name, callback)
    }
  }

  return wrap
}

globalThis.it = withDoneCallback(vitestIt)
globalThis.test = withDoneCallback(vitestTest)

afterEach(function () {
  nock.restore()
  nock.recorder.clear()
  nock.abortPendingRequests()
  nock.cleanAll()
  nock.enableNetConnect()
  nock.emitter.removeAllListeners()
  // It's important that Sinon is restored before Nock is reactivated for tests that stub/spy built-in methods,
  // otherwise Sinon loses track of the stubs and can't restore them.
  sinon.restore()
  nock.activate()
})
