import http from 'node:http'
import https from 'node:https'
import { URLSearchParams } from 'node:url'
import zlib from 'node:zlib'
import sinon from 'sinon'
import { expect } from 'vitest'
import nock from '../../index.ts'

import got from './got_client.js'
import * as servers from '../servers/index.js'

describe('Recorder', () => {
  let globalCount

  beforeEach(() => {
    globalCount = Object.keys(global).length
  })

  afterEach(() => {
    let leaks = Object.keys(global).splice(globalCount, Number.MAX_VALUE)
    if (leaks.length === 1 && leaks[0] === '_key') {
      leaks = []
    }
    expect(leaks).toHaveLength(0)
  })

  it('when request port is different, use the alternate port', async () => {
    nock.restore()
    nock.recorder.clear()
    nock.recorder.rec(true)

    const { origin, port } = await servers.startHttpServer()

    expect(port).not.to.equal(80)

    await got.post(origin)

    const recorded = nock.recorder.play()
    expect(recorded).to.have.lengthOf(1)
    expect(recorded[0]).to.include(`nock('http://localhost:${port}',`)
  })

  it('recording turns off nock interception (backward compatibility behavior)', () => {
    //  We ensure that there are no overrides.
    nock.restore()
    expect(nock.isActive()).to.equal(false)
    //  We active the nock overriding - as it's done by merely loading nock.
    nock.activate()
    expect(nock.isActive()).to.equal(true)
    //  We start recording.
    nock.recorder.rec()
    //  Nothing happens (nothing has been thrown) - which was the original behavior -
    //  and mocking has been deactivated.
    expect(nock.isActive()).to.equal(false)
  })

  it('records', async () => {
    const gotRequest = sinon.spy()

    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    const { origin, port } = await servers.startHttpServer(
      (request, response) => {
        gotRequest()
        response.writeHead(200)
        response.end()
      },
    )

    nock.recorder.rec(true)

    await got.post(origin)

    expect(gotRequest.calledOnce).to.equal(true)

    nock.restore()

    const recorded = nock.recorder.play()
    expect(recorded).to.have.lengthOf(1)
    expect(typeof recorded[0]).to.equal('string')
    // TODO: Use chai-string?
    expect(
      recorded[0].startsWith(
        `\nnock('http://localhost:${port}', {"encodedQueryParams":true})\n  .post('/')`,
      ),
    ).to.equal(true)
  })

  for (const method of ['PROPFIND', 'COPY', 'GET', 'POST', 'MERGE']) {
    for (const body of ['', 'request body']) {
      if (method === 'GET' && body) continue

      it(`replays recorded ${method} requests with ${body ? 'a body' : 'no body'}`, async () => {
        nock.restore()
        nock.recorder.clear()
        const { origin } = await servers.startHttpServer(
          (request, response) => {
            response.end('recorded response')
          },
        )
        nock.recorder.rec({ dont_print: true })

        const send = () =>
          new Promise((resolve, reject) => {
            const request = http.request(
              `${origin}/resource?version=1`,
              { method },
              response => {
                let result = ''
                response.on('data', chunk => {
                  result += chunk
                })
                response.on('end', () => resolve(result))
              },
            )
            request.on('error', reject)
            request.end(body)
          })

        expect(await send()).to.equal('recorded response')
        nock.restore()
        const recorded = nock.recorder.play()
        expect(recorded).to.have.lengthOf(1)
        nock.activate()
        nock.disableNetConnect()
        Function('nock', recorded[0])(nock)
        expect(await send()).to.equal('recorded response')
        expect(nock.isDone()).to.be.true()
      })
    }
  }

  it('records parallel requests', async () => {
    const gotRequest = sinon.spy()

    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    const { origin } = await servers.startHttpServer((request, response) => {
      gotRequest()
      response.writeHead(200)
      response.end()
    })

    nock.recorder.rec(true)

    await Promise.all([got.post(origin), got.post(origin)])

    expect(gotRequest.calledTwice).to.equal(true)

    nock.restore()

    const recorded = nock.recorder.play()
    expect(recorded).to.have.lengthOf(2)
  })

  it('records objects', async () => {
    const gotRequest = sinon.spy()

    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    const { origin } = await servers.startHttpServer((request, response) => {
      gotRequest()
      response.writeHead(200)
      response.end()
    })

    nock.recorder.rec({
      dont_print: true,
      output_objects: true,
    })

    const requestBody = '0123455'
    await got.post(origin, { body: requestBody })

    expect(gotRequest.calledOnce).to.equal(true)
    nock.restore()
    const recorded = nock.recorder.play()
    expect(recorded).to.have.lengthOf(1)
    expect(recorded[0]).to.include({
      scope: origin,
      method: 'POST',
      body: requestBody,
    })
  })

  it('logs recorded objects', async () => {
    const gotRequest = sinon.spy()
    const loggingFn = sinon.spy()

    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    const { origin } = await servers.startHttpServer((request, response) => {
      gotRequest()
      response.writeHead(200)
      response.end()
    })

    nock.recorder.rec({
      logging: loggingFn,
      output_objects: true,
    })

    await got.post(origin)

    expect(gotRequest.calledOnce).to.equal(true)
    expect(loggingFn.calledOnce).to.equal(true)
    expect(
      loggingFn
        .getCall(0)
        .args[0].startsWith(
          '\n<<<<<<-- cut here -->>>>>>\n{\n  "scope": "http://localhost:',
        ),
    ).to.equal(true)
  })

  it('records objects and correctly stores JSON object in body', async () => {
    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    const { origin } = await servers.startHttpServer()

    nock.recorder.rec({
      dont_print: true,
      output_objects: true,
    })

    const exampleBody = { foo: 123 }

    await got.post(origin, {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(exampleBody),
    })

    nock.restore()
    const recorded = nock.recorder.play()
    nock.recorder.clear()
    nock.activate()

    expect(recorded).to.have.lengthOf(1)

    // TODO See https://github.com/nock/nock/issues/1229

    // This is the current behavior: store body as decoded JSON.
    expect(recorded[0]).to.deep.include({ body: exampleBody })

    // This is the desired behavior: store the body as encoded JSON. The second
    // test shows desired behavior: store body as encoded JSON so that JSON
    // strings can be correctly matched at runtime. Because headers are not
    // stored in the recorder output, it is impossible for the loader to
    // differentiate a stored JSON string from a non-JSON body.
    // expect(recorded[0]).to.include({ body: JSON.stringify(exampleBody) })
  })

  it('records and replays multiple set-cookie response headers', async () => {
    const cookies = ['session=abc; Path=/; HttpOnly', 'csrf=xyz; Path=/']
    const { origin } = await servers.startHttpServer((request, response) => {
      response.writeHead(200, { 'set-cookie': cookies })
      response.end('ok')
    })

    nock.restore()
    nock.recorder.clear()
    nock.recorder.rec({
      dont_print: true,
      output_objects: true,
    })

    const response1 = await got(origin)
    expect(response1.body).to.equal('ok')

    nock.restore()
    const recorded = nock.recorder.play()
    nock.recorder.clear()
    nock.activate()

    expect(recorded).to.have.lengthOf(1)
    expect(recorded[0].rawHeaders['set-cookie']).to.deep.equal(cookies)

    const nocks = nock.define(recorded)
    const response2 = await got(origin)
    expect(response2.headers['set-cookie']).to.deep.equal(cookies)
    nocks.forEach(nock => nock.done())
  })

  it('records multiple set-cookie response headers in generated code', async () => {
    const cookies = ['session=abc; Path=/; HttpOnly', 'csrf=xyz; Path=/']
    const { origin } = await servers.startHttpServer((request, response) => {
      response.writeHead(200, { 'set-cookie': cookies })
      response.end('ok')
    })

    nock.restore()
    nock.recorder.clear()
    nock.recorder.rec({ dont_print: true })

    const response = await got(origin)
    expect(response.body).to.equal('ok')

    nock.restore()
    const recorded = nock.recorder.play()
    nock.recorder.clear()
    nock.activate()

    expect(recorded).to.have.lengthOf(1)
    expect(recorded[0]).to.include(
      `'set-cookie': [ '${cookies[0]}', '${cookies[1]}' ]`,
    )
  })

  it('records and replays objects correctly', async () => {
    const exampleText = '<html><body>example</body></html>'

    const { origin } = await servers.startHttpServer((request, response) => {
      switch (request.url) {
        case '/':
          response.writeHead(302, { Location: '/abc' })
          break
        case '/abc':
          response.write(exampleText)
          break
      }
      response.end()
    })

    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    nock.recorder.rec({
      dont_print: true,
      output_objects: true,
    })

    const response1 = await got(origin)
    expect(response1.body).to.equal(exampleText)

    nock.restore()
    const recorded = nock.recorder.play()
    nock.recorder.clear()
    nock.activate()

    expect(recorded).to.have.lengthOf(2)
    const nocks = nock.define(recorded)

    const response2 = await got(origin)
    expect(response2.body).to.equal(exampleText)
    nocks.forEach(nock => nock.done())
  })

  it('records and replays correctly with filteringRequestBody', async () => {
    const responseBody = '<html><body>example</body></html>'
    const { origin } = await servers.startHttpServer((request, response) => {
      response.write(responseBody)
      response.end()
    })

    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    nock.recorder.rec({
      dont_print: true,
      output_objects: true,
    })

    const response1 = await got(origin)
    expect(response1.body).to.equal(responseBody)
    expect(response1.headers).toBeTruthy()

    nock.restore()
    const recorded = nock.recorder.play()
    nock.recorder.clear()
    nock.activate()

    expect(recorded).to.have.lengthOf(1)
    const onFilteringRequestBody = sinon.spy()
    const [definition] = recorded
    definition.filteringRequestBody = (body, aRecodedBody) => {
      onFilteringRequestBody()
      expect(body).to.equal(aRecodedBody)
      return body
    }
    const nocks = nock.define([definition])

    const response2 = await got(origin)
    expect(response2.body).to.equal(responseBody)
    nocks.forEach(nock => nock.done())
    expect(onFilteringRequestBody.calledOnce).to.equal(true)
  })

  // https://github.com/nock/nock/issues/29
  it('http request without callback should not crash', done => {
    const serverFinished = sinon.spy()

    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    servers.startHttpServer().then(({ port }) => {
      nock.recorder.rec(true)
      const req = http.request({
        host: 'localhost',
        port,
        method: 'GET',
        path: '/',
      })

      req.on('response', res => {
        res.once('end', () => {
          expect(serverFinished.calledOnce).to.equal(true)
          done()
        })
        res.resume()
      })

      req.end()
      serverFinished()
    })
  })

  it('checks that data is specified', () => {
    nock.restore()
    nock.recorder.clear()
    nock.recorder.rec(true)

    const req = http.request({
      method: 'POST',
      host: 'localhost',
      path: '/',
      port: '80',
      body: undefined,
    })

    expect(() => req.write()).to.throw(
      Error,
      'The "chunk" argument must be of type string or an instance of Buffer or Uint8Array. Received undefined',
    )
    req.abort()
  })

  it('when request body is json, it goes unstringified', async () => {
    const { origin } = await servers.startHttpServer()

    nock.restore()
    nock.recorder.clear()
    nock.recorder.rec(true)

    const payload = { a: 1, b: true }

    await got.post(origin, { body: JSON.stringify(payload) })

    const recorded = nock.recorder.play()
    expect(recorded).to.have.lengthOf(1)
    expect(recorded[0]).to.include('.post(\'/\', {"a":1,"b":true})')
  })

  it('when request body is json, it goes unstringified in objects', async () => {
    const { origin } = await servers.startHttpServer()

    nock.restore()
    nock.recorder.clear()
    nock.recorder.rec({ dont_print: true, output_objects: true })

    const payload = { a: 1, b: true }

    await got.post(origin, { body: JSON.stringify(payload) })

    const recorded = nock.recorder.play()
    expect(recorded).to.have.lengthOf(1)
    expect(typeof recorded[0]).to.equal('object')
    expect(typeof recorded[0].body).to.equal('object')
    expect(recorded[0].body).to.deep.equal(payload)
  })

  it('records nonstandard ports', done => {
    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    const requestBody = 'ABCDEF'
    const responseBody = '012345'

    const requestListener = (req, res) => {
      res.end(responseBody)
    }

    servers.startHttpServer(requestListener).then(({ origin, port }) => {
      nock.recorder.rec({
        dont_print: true,
        output_objects: true,
      })

      // Confidence check that we have a non-standard port.
      expect(port).toBeGreaterThan(8000)
      const req = http.request(
        {
          host: 'localhost',
          method: 'POST',
          port,
          path: '/',
        },
        res => {
          res.resume()
          res.once('end', () => {
            nock.restore()
            const recorded = nock.recorder.play()
            expect(recorded).to.have.lengthOf(1)
            expect(typeof recorded[0]).to.equal('object')
            expect(recorded[0]).to.include({
              scope: origin,
              method: 'POST',
              body: requestBody,
              status: 200,
              response: responseBody,
            })
            done()
          })
        },
      )

      req.end(requestBody)
    })
  })

  it('`req.end()` accepts and calls a callback when recording', done => {
    const onEnd = sinon.spy()

    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    servers.startHttpServer().then(({ port }) => {
      nock.recorder.rec({ dont_print: true })

      const req = http.request(
        {
          hostname: 'localhost',
          port,
          path: '/',
          method: 'GET',
        },
        res => {
          expect(onEnd.calledOnce).to.equal(true)
          expect(res.statusCode).to.equal(200)
          res.on('end', () => {
            done()
          })
          res.resume()
        },
      )

      req.end(onEnd)
    })
  })

  // https://nodejs.org/api/http.html#http_request_end_data_encoding_callback
  it('when recording, when `req.end()` is called with only data and a callback, the callback is invoked and the data is sent', done => {
    const onEnd = sinon.spy()

    let requestBody = ''
    const requestListener = (request, response) => {
      request.on('data', data => {
        requestBody += data
      })
      request.on('end', () => {
        response.writeHead(200)
        response.end()
      })
    }

    nock.restore()
    nock.recorder.clear()

    servers.startHttpServer(requestListener).then(({ port }) => {
      nock.recorder.rec({ dont_print: true })

      const req = http.request(
        {
          hostname: 'localhost',
          port,
          path: '/',
          method: 'POST',
        },
        res => {
          expect(onEnd.calledOnce).to.equal(true)
          expect(res.statusCode).to.equal(200)

          res.on('end', () => {
            expect(requestBody).to.equal('foobar')
            done()
          })
          res.resume()
        },
      )

      req.end('foobar', onEnd)
    })
  })

  it('`rec()` throws when reinvoked with already recorder requests', () => {
    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    nock.recorder.rec()
    expect(() => nock.recorder.rec()).to.throw(
      Error,
      'Nock recording already in progress',
    )
  })

  it('records https correctly', done => {
    const requestBody = '012345'
    const responseBody = '<html><body>example</body></html>'

    const requestListener = (request, response) => {
      response.write(responseBody)
      response.end()
    }

    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    nock.recorder.rec({
      dont_print: true,
      output_objects: true,
    })

    servers.startHttpsServer(requestListener).then(({ origin, port }) => {
      https
        .request(
          {
            method: 'POST',
            host: 'localhost',
            port,
            path: '/',
            rejectUnauthorized: false,
          },
          res => {
            res.resume()
            res.once('end', () => {
              nock.restore()
              const recorded = nock.recorder.play()
              expect(recorded).to.have.lengthOf(1)
              expect(typeof recorded[0]).to.equal('object')
              expect(recorded[0]).to.include({
                scope: origin,
                method: 'POST',
                body: requestBody,
                status: 200,
                response: responseBody,
              })
              done()
            })
          },
        )
        .end(requestBody)
    })
  })

  it('records request headers correctly as an object', done => {
    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    servers.startHttpServer().then(({ port }) => {
      nock.recorder.rec({
        dont_print: true,
        output_objects: true,
        enable_reqheaders_recording: true,
      })

      http
        .request(
          {
            hostname: 'localhost',
            port,
            path: '/',
            method: 'GET',
            auth: 'foo:bar',
          },
          res => {
            res.resume()
            res.once('end', () => {
              nock.restore()
              const recorded = nock.recorder.play()
              expect(recorded).to.have.lengthOf(1)
              expect(typeof recorded[0]).to.equal('object')
              expect(recorded[0]).to.deep.include({
                reqheaders: {
                  connection: 'keep-alive',
                  host: `localhost:${port}`,
                  authorization: `Basic ${Buffer.from('foo:bar').toString(
                    'base64',
                  )}`,
                },
              })
              done()
            })
          },
        )
        .end()
    })
  })

  it('records request headers correctly when not outputting objects', async () => {
    const gotRequest = sinon.spy()

    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    const { origin } = await servers.startHttpServer((request, response) => {
      gotRequest()
      response.writeHead(200)
      response.end()
    })

    nock.recorder.rec({
      dont_print: true,
      enable_reqheaders_recording: true,
    })

    await got.post(origin, { headers: { 'X-Foo': 'bar' } })
    expect(gotRequest.calledOnce).to.equal(true)

    nock.restore()

    const recorded = nock.recorder.play()
    expect(recorded).to.have.lengthOf(1)
    expect(typeof recorded[0]).to.equal('string')
    expect(recorded[0]).to.include('  .matchHeader("x-foo", "bar")')
  })

  it('records and replays gzipped nocks correctly', async () => {
    const exampleText = '<html><body>example</body></html>'

    const { origin } = await servers.startHttpServer((request, response) => {
      zlib.gzip(exampleText, (err, result) => {
        expect(err).to.equal(null)
        response.writeHead(200, { 'content-encoding': 'gzip' })
        response.end(result)
      })
    })

    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    nock.recorder.rec({
      dont_print: true,
      output_objects: true,
    })

    const response1 = await got(origin)
    expect(response1.body).to.equal(exampleText)

    nock.restore()
    const recorded = nock.recorder.play()
    nock.recorder.clear()
    nock.activate()

    expect(recorded).to.have.lengthOf(1)
    expect(recorded[0].rawHeaders).to.include({ 'content-encoding': 'gzip' })
    const nocks = nock.define(recorded)

    const response2 = await got(origin, {
      decompress: false,
      responseType: 'buffer',
    })
    expect(response2.headers).to.include({ 'content-encoding': 'gzip' })
    expect(zlib.gunzipSync(response2.body).toString()).to.equal(exampleText)

    nocks.forEach(nock => nock.done())
  })

  it('records and replays the response body', async () => {
    const exampleBody = '<html><body>example</body></html>'

    const { origin } = await servers.startHttpServer((request, response) => {
      switch (request.url) {
        case '/':
          response.writeHead(302, { Location: '/abc' })
          break
        case '/abc':
          response.write(exampleBody)
          break
      }
      response.end()
    })

    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    nock.recorder.rec({
      dont_print: true,
      output_objects: true,
    })

    const response1 = await got(origin)
    expect(response1.body).to.equal(exampleBody)

    nock.restore()
    const recorded = nock.recorder.play()
    nock.recorder.clear()
    nock.activate()

    // Two requests, on account of the redirect.
    expect(recorded).to.have.lengthOf(2)
    const nocks = nock.define(recorded)

    const response2 = await got(origin)
    expect(response2.body).to.equal(exampleBody)
    nocks.forEach(nock => nock.done())
  })

  it('when encoding is set during recording, body is still recorded correctly', done => {
    const responseBody = '<html><body>example</body></html>'

    const requestListener = (request, response) => {
      response.write(responseBody)
      response.end()
    }

    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    servers.startHttpServer(requestListener).then(({ port }) => {
      nock.recorder.rec({
        dont_print: true,
        output_objects: true,
      })

      const req = http.request(
        { host: 'localhost', port, path: '/', method: 'POST' },
        res => {
          res.setEncoding('hex')

          const hexChunks = []
          res.on('data', data => {
            hexChunks.push(data)
          })

          res.on('end', async () => {
            nock.restore()
            const recorded = nock.recorder.play()
            nock.recorder.clear()
            nock.activate()

            // Confidence check: we're getting hex.
            expect(hexChunks.join('')).to.equal(
              Buffer.from(responseBody, 'utf8').toString('hex'),
            )

            // Assert: we're recording utf-8.
            expect(recorded).to.have.lengthOf(1)
            expect(recorded[0]).to.include({ response: responseBody })

            done()
          })
        },
      )
      req.end()
    })
  })

  it("doesn't record request headers by default", done => {
    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    servers.startHttpServer().then(({ port }) => {
      nock.recorder.rec({
        dont_print: true,
        output_objects: true,
      })

      http
        .request(
          {
            hostname: 'localhost',
            port,
            path: '/',
            method: 'GET',
            auth: 'foo:bar',
          },
          res => {
            res.resume()
            res.once('end', () => {
              nock.restore()
              const recorded = nock.recorder.play()
              expect(recorded).to.have.lengthOf(1)
              expect(typeof recorded[0]).to.equal('object')
              expect(recorded[0].reqheaders).to.equal(undefined)
              done()
            })
          },
        )
        .end()
    })
  })

  it('will call a custom logging function', done => {
    // This also tests that use_separator is on by default.
    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    servers.startHttpServer().then(({ port }) => {
      const loggingFn = sinon.spy()
      nock.recorder.rec({ logging: loggingFn })

      http
        .request(
          {
            hostname: 'localhost',
            port,
            path: '/',
            method: 'GET',
            auth: 'foo:bar',
          },
          res => {
            res.resume()
            res.once('end', () => {
              nock.restore()

              nock.recorder.play()
              expect(loggingFn.calledOnce).to.equal(true)
              expect(typeof loggingFn.getCall(0).args[0]).to.equal('string')
              done()
            })
          },
        )
        .end()
    })
  })

  it('use_separator:false is respected', done => {
    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    servers.startHttpServer().then(({ port }) => {
      const loggingFn = sinon.spy()
      nock.recorder.rec({
        logging: loggingFn,
        output_objects: true,
        use_separator: false,
      })

      http
        .request(
          {
            hostname: 'localhost',
            port,
            path: '/',
            method: 'GET',
            auth: 'foo:bar',
          },
          res => {
            res.resume()
            res.once('end', () => {
              nock.restore()
              nock.recorder.play()
              expect(loggingFn.calledOnce).to.equal(true)
              // This is still an object, because the "cut here" strings have not
              // been appended.
              expect(typeof loggingFn.getCall(0).args[0]).to.equal('object')
              done()
            })
          },
        )
        .end()
    })
  })

  it('records request headers except user-agent if enable_reqheaders_recording is set to true', done => {
    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    servers.startHttpServer().then(({ port }) => {
      nock.recorder.rec({
        dont_print: true,
        output_objects: true,
        enable_reqheaders_recording: true,
      })

      http
        .request(
          {
            hostname: 'localhost',
            port,
            path: '/',
            method: 'GET',
            auth: 'foo:bar',
          },
          res => {
            res.resume()
            res.once('end', () => {
              nock.restore()
              const recorded = nock.recorder.play()
              expect(recorded).to.have.lengthOf(1)
              expect(typeof recorded[0]).to.equal('object')
              expect(typeof recorded[0].reqheaders).to.equal('object')
              expect(recorded[0].reqheaders['user-agent']).to.equal(undefined)
              done()
            })
          },
        )
        .end()
    })
  })

  it('records query parameters', async () => {
    const { origin } = await servers.startHttpServer()

    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    nock.recorder.rec({
      dont_print: true,
      output_objects: true,
    })

    await got(origin, {
      searchParams: { q: 'test search' },
    })

    nock.restore()
    const recorded = nock.recorder.play()
    expect(recorded).to.have.lengthOf(1)
    expect(recorded[0]).to.include({ path: '/?q=test+search' })
  })

  it('encodes the query parameters when not outputting objects', async () => {
    const { origin } = await servers.startHttpServer()

    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    nock.recorder.rec({
      dont_print: true,
      output_objects: false,
    })

    await got(origin, {
      searchParams: { q: 'test search++' },
    })

    nock.restore()
    const recorded = nock.recorder.play()
    expect(recorded).to.have.lengthOf(1)
    expect(recorded[0]).to.include('test%20search%2B%2B')
  })

  // https://github.com/nock/nock/issues/193
  it('works with clients listening for readable', done => {
    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    const requestBody = 'ABCDEF'
    const responseBody = '012345'

    const requestListener = (req, res) => {
      res.end(responseBody)
    }

    servers.startHttpServer(requestListener).then(({ origin, port }) => {
      nock.recorder.rec({ dont_print: true, output_objects: true })

      http
        .request(
          {
            host: 'localhost',
            method: 'POST',
            port,
            path: '/',
          },
          res => {
            let readableCount = 0
            let chunkCount = 0

            res.on('readable', () => {
              ++readableCount
              let chunk
              while ((chunk = res.read()) !== null) {
                expect(chunk.toString()).to.equal(responseBody)
                ++chunkCount
              }
            })

            res.once('end', () => {
              expect(readableCount).to.equal(1)
              expect(chunkCount).to.equal(1)

              const recorded = nock.recorder.play()
              expect(recorded).to.have.lengthOf(1)
              expect(typeof recorded[0]).to.equal('object')
              expect(recorded[0]).to.include({
                scope: origin,
                method: 'POST',
                body: requestBody,
                status: 200,
                response: responseBody,
              })
              done()
            })
          },
        )
        .end(requestBody)
    })
  })

  it('outputs query string parameters using query()', async () => {
    const { origin } = await servers.startHttpServer()

    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    nock.recorder.rec(true)

    await got(origin, {
      searchParams: { param1: 1, param2: 2 },
    })

    const recorded = nock.recorder.play()
    expect(recorded).to.have.lengthOf(1)
    expect(typeof recorded[0]).to.equal('string')
    expect(recorded[0]).to.include(`.query({"param1":"1","param2":"2"})`)
  })

  it('outputs query string arrays correctly', async () => {
    const { origin } = await servers.startHttpServer()

    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    nock.recorder.rec(true)

    await got(origin, {
      searchParams: new URLSearchParams([
        ['foo', 'bar'],
        ['foo', 'baz'],
      ]),
    })

    const recorded = nock.recorder.play()
    expect(recorded).to.have.lengthOf(1)
    expect(typeof recorded[0]).to.equal('string')
    expect(recorded[0]).to.include(`.query({"foo":["bar","baz"]})`)
  })

  it('removes query params from the path and puts them in query()', done => {
    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    servers.startHttpServer().then(({ port }) => {
      nock.recorder.rec(true)
      http
        .request(
          {
            method: 'POST',
            host: 'localhost',
            port,
            path: '/?param1=1&param2=2',
          },
          res => {
            res.resume()
            res.once('end', () => {
              const recorded = nock.recorder.play()
              expect(recorded).to.have.lengthOf(1)
              expect(typeof recorded[0]).to.equal('string')
              expect(recorded[0]).to.include(`nock('http://localhost:${port}',`)
              expect(recorded[0]).to.include(
                `.query({"param1":"1","param2":"2"})`,
              )
              done()
            })
          },
        )
        .end('ABCDEF')
    })
  })

  // https://github.com/nock/nock/issues/2136
  it('escapes single quotes in the path', async () => {
    const { origin } = await servers.startHttpServer()

    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    nock.recorder.rec(true)

    await got(`${origin}/foo'bar'baz`)

    const recorded = nock.recorder.play()
    expect(recorded).to.have.lengthOf(1)
    expect(typeof recorded[0]).to.equal('string')
    expect(recorded[0]).to.include(`.get('/foo\\'bar\\'baz')`)
  })

  it('respects http.request() consumers', done => {
    const requestListener = (req, res) => {
      res.write('foo')
      setTimeout(() => {
        res.end('bar')
      }, 25)
    }

    servers.startHttpServer(requestListener).then(({ port }) => {
      nock.restore()
      nock.recorder.clear()
      nock.recorder.rec({
        dont_print: true,
        output_objects: true,
      })

      const req = http.request(
        {
          host: 'localhost',
          port,
          path: '/',
        },
        res => {
          let buffer = Buffer.from('')

          setTimeout(() => {
            res
              .on('data', data => {
                buffer = Buffer.concat([buffer, data])
              })
              .on('end', () => {
                nock.restore()
                expect(buffer.toString()).to.equal('foobar')
                done()
              })
          })
        },
        50,
      )

      req.end()
    })
  })

  it('records and replays binary response correctly', done => {
    nock.restore()
    nock.recorder.clear()
    expect(nock.recorder.play()).toHaveLength(0)

    nock.recorder.rec({
      output_objects: true,
      dont_print: true,
    })

    const transparentGifHex =
      '47494638396101000100800000000000ffffff21f90401000000002c000000000100010000020144003b'
    const transparentGifBuffer = Buffer.from(transparentGifHex, 'hex')

    const requestListener = (request, response) => {
      response.writeHead(201, {
        'Content-Type': 'image/gif',
        'Content-Length': transparentGifBuffer.length,
      })
      response.write(transparentGifBuffer, 'binary')
      response.end()
    }

    servers.startHttpServer(requestListener).then(server => {
      const options = {
        method: 'PUT',
        host: 'localhost',
        port: server.port,
        path: '/clear.gif',
        headers: {
          'Content-Type': 'image/gif',
          'Content-Length': transparentGifBuffer.length,
        },
      }

      const postRequest1 = http.request(options, response => {
        const data = []

        response.on('data', chunk => {
          data.push(chunk)
        })

        response.on('end', async () => {
          expect(Buffer.concat(data).toString('hex')).to.equal(
            transparentGifHex,
          )

          const recordedFixtures = nock.recorder.play()

          server.close(error => {
            server = undefined
            expect(error).to.equal(undefined)

            nock.restore()
            nock.activate()
            nock.define(recordedFixtures)

            // Send same post request again.
            const postRequest2 = http.request(options, response => {
              const data = []

              response.on('data', chunk => {
                data.push(chunk)
              })

              response.on('end', () => {
                expect(Buffer.concat(data).toString('hex')).to.equal(
                  transparentGifHex,
                )
                done()
              })
            })

            postRequest2.write(transparentGifBuffer)
            postRequest2.end()
          })
        })
      })

      postRequest1.write(transparentGifBuffer)
      postRequest1.end()
    })
  })

  // https://github.com/nock/nock/issues/2086
  it('should not resume the response stream', done => {
    nock.recorder.rec(true)

    servers.startHttpServer().then(({ origin }) => {
      const req = http.request(origin)

      req.on('response', res => {
        // wait for an iteration of the event loop to prove that the `end`
        // listener is being added after a delay. We want to show that callers
        // have time to register listeners before they manually call `resume`.
        setImmediate(() => {
          res.on('end', () => done())
          res.resume()
        })
      })

      req.end()
    })
  })
})
