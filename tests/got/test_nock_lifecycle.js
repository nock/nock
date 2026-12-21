import http from 'node:http'
import { expect } from 'vitest'
import nock from '../../index.ts'
import sinon from 'sinon'
import assertRejects from 'assert-rejects'

import got from './got_client.js'
import * as servers from '../servers/index.js'

describe('Nock lifecycle functions', () => {
  describe('`activate()`', () => {
    it('double activation throws exception', () => {
      nock.restore()
      expect(nock.isActive()).to.equal(false)

      nock.activate()
      expect(nock.isActive()).to.equal(true)

      expect(() => nock.activate()).to.throw(Error, 'Nock already active')

      expect(nock.isActive()).to.equal(true)
    })

    it('(re-)activate after restore', async () => {
      const onResponse = sinon.spy()

      const { origin } = await servers.startHttpServer((request, response) => {
        onResponse()

        if (request.url === '/') {
          response.writeHead(200)
          response.write('server served a response')
        }

        response.end()
      })

      const scope = nock(origin).get('/').reply(304, 'served from our mock')

      nock.restore()
      expect(nock.isActive()).to.equal(false)

      expect(await got(origin)).to.include({ statusCode: 200 })

      expect(scope.isDone()).to.equal(false)

      nock.activate()
      expect(nock.isActive()).to.equal(true)

      expect(await got(origin)).to.include({ statusCode: 304 })

      expect(scope.isDone()).to.equal(true)

      expect(onResponse.calledOnce).to.equal(true)
    })
  })

  describe('`cleanAll()`', () => {
    it('removes a half-consumed mock', async () => {
      nock('http://example.test').get('/').twice().reply()

      await got('http://example.test/')

      nock.cleanAll()

      await assertRejects(got('http://example.test/'), err => {
        expect(err).to.include({ name: 'RequestError', code: 'ENOTFOUND' })
        return true
      })
    })

    it('removes pending mocks from all scopes', () => {
      const scope1 = nock('http://example.test')
        .get('/somepath')
        .reply(200, 'hey')
      expect(scope1.pendingMocks()).to.deep.equal([
        'GET http://example.test:80/somepath',
      ])
      const scope2 = nock('http://example.test')
        .get('/somepath')
        .reply(200, 'hey')
      expect(scope2.pendingMocks()).to.deep.equal([
        'GET http://example.test:80/somepath',
      ])

      nock.cleanAll()

      expect(scope1.pendingMocks()).toHaveLength(0)
      expect(scope2.pendingMocks()).toHaveLength(0)
    })

    it('removes persistent mocks', async () => {
      nock('http://example.test').persist().get('/').reply()

      nock.cleanAll()

      await assertRejects(got('http://example.test/'), err => {
        expect(err).to.include({
          name: 'RequestError',
          code: 'ENOTFOUND',
        })
        return true
      })
    })
  })

  describe('`isDone()`', () => {
    it('returns false while a mock is pending, and true after it is consumed', async () => {
      const scope = nock('http://example.test').get('/').reply()

      expect(nock.isDone()).to.equal(false)

      await got('http://example.test/')

      expect(nock.isDone()).to.equal(true)

      scope.done()
    })
  })

  describe('`pendingMocks()`', () => {
    it('returns the expected array while a mock is pending, and an empty array after it is consumed', async () => {
      nock('http://example.test').get('/').reply()

      expect(nock.pendingMocks()).to.deep.equal(['GET http://example.test:80/'])

      await got('http://example.test/')

      expect(nock.pendingMocks()).toHaveLength(0)
    })
  })

  describe('`activeMocks()`', () => {
    it('returns the expected array for incomplete mocks', () => {
      nock('http://example.test').get('/').reply(200)
      expect(nock.activeMocks()).to.deep.equal(['GET http://example.test:80/'])
    })

    it("activeMocks doesn't return completed mocks", async () => {
      nock('http://example.test').get('/').reply()

      await got('http://example.test/')
      expect(nock.activeMocks()).toHaveLength(0)
    })

    it("activeMocks doesn't return duplicate mocks", () => {
      nock('http://example.test')
        .get('/')
        .reply()
        .get('/second')
        .reply()
        .get('/third')
        .reply()

      expect(nock.activeMocks()).to.deep.equal([
        'GET http://example.test:80/',
        'GET http://example.test:80/second',
        'GET http://example.test:80/third',
      ])
    })
  })

  describe('resetting nock catastrophically while a request is in progress', () => {
    it('is handled gracefully', async () => {
      // While invoking cleanAll() from a nock request handler isn't very
      // realistic, it's possible that user code under test could crash, causing
      // before or after hooks to fire, which invoke `nock.cleanAll()`. A little
      // extreme, though if this does happen, we may as well be graceful about it.
      function somethingBad() {
        nock.cleanAll()
      }

      const responseBody = 'hi'
      const scope = nock('http://example.test')
        .get('/somepath')
        .reply(200, () => {
          somethingBad()
          return responseBody
        })

      const { body } = await got('http://example.test/somepath')

      expect(body).to.equal(responseBody)
      scope.done()
    })
  })

  describe('`abortPendingRequests()`', () => {
    it('prevents the request from completing', done => {
      const onResponseEnd = sinon.spy()

      nock('http://example.test').get('/').delay(100).reply(200, 'OK')

      http.get('http://example.test', res => {
        res.on('end', onResponseEnd)
      })

      setTimeout(() => {
        expect(onResponseEnd.called).to.equal(false)
        done()
      }, 200)
      setImmediate(nock.abortPendingRequests)
    })
  })
})
