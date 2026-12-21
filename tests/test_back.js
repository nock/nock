import crypto from 'node:crypto'
import http from 'node:http'
import fs from 'node:fs'
import { expect } from 'vitest'
import path from 'node:path'
import rimraf from 'rimraf'
import sinon from 'sinon'
import nock from '../index.ts'
import { startHttpServer } from './servers/index.js'

const { back: nockBack } = nock

function testNock(done) {
  const onData = sinon.spy()

  const scope = nock('http://www.example.test')
    .get('/')
    .reply(200, 'Hello World!')

  http
    .request(
      {
        host: 'www.example.test',
        path: '/',
        port: 80,
      },
      res => {
        expect(res.statusCode).to.equal(200)
        res.once('end', () => {
          expect(onData.called).to.equal(true)
          scope.done()
          done()
        })
        res.on('data', data => {
          onData()
          expect(data).toBeInstanceOf(Buffer)
          expect(data.toString()).to.equal('Hello World!')
        })
      },
    )
    .end()
}

function nockBackWithFixture(mochaDone, scopesLoaded) {
  const scopesLength = scopesLoaded ? 1 : 0

  nockBack('good_request.json', function (nockDone) {
    expect(this.scopes).to.have.length(scopesLength)
    http.get('http://www.example.test/', async () => {
      this.assertScopesFinished()
      nockDone()
      mochaDone()
    })
  })
}

const requestListener = (request, response) => {
  response.writeHead(217) // non-standard status code to ensure the response is not live
  response.write('server served a response')
  response.end()
}

// TODO: This was added as a temporary patch. It's possible that we don't need
// both `good_request.json`/`nockBackWithFixture()` on google.com and a second
// pair on localhost. Consolidate them if possible. Otherwise remove this
// comment.
function nockBackWithFixtureLocalhost(mochaDone) {
  nockBack('goodRequestLocalhost.json', function (nockDone) {
    expect(this.scopes).toHaveLength(0)

    startHttpServer(requestListener).then(server => {
      const request = http.request(
        {
          host: 'localhost',
          path: '/',
          port: server.address().port,
        },
        response => {
          expect(response.statusCode).to.equal(217)
          this.assertScopesFinished()
          nockDone()
          mochaDone()
        },
      )

      request.on('error', () => expect.fail())
      request.end()
    })
  })
}

describe('Nock Back', () => {
  beforeEach(() => {
    nockBack.fixtures = path.resolve(import.meta.dirname, 'fixtures')
  })

  it('should throw an exception when fixtures is not set', () => {
    nockBack.fixtures = undefined

    expect(nockBack).to.throw('Back requires nock.back.fixtures to be set')
  })

  it('should throw an exception when fixtureName is not a string', () => {
    expect(nockBack).to.throw('Parameter fixtureName must be a string')
  })

  it('should return a promise when neither options nor nockbackFn are specified', done => {
    nockBack('test-promise-fixture.json').then(({ nockDone, context }) => {
      expect(typeof nockDone).to.equal('function')
      expect(typeof context).to.equal('object')
      done()
    })
  })

  it('should throw an exception when a hook is not a function', () => {
    expect(() =>
      nockBack('good_request.json', { before: 'not-a-function-innit' }),
    ).to.throw('processing hooks must be a function')
  })

  it('should return a promise when nockbackFn is not specified', done => {
    nockBack('test-promise-fixture.json', { test: 'options' }).then(
      ({ nockDone, context }) => {
        expect(typeof nockDone).to.equal('function')
        expect(typeof context).to.equal('object')
        done()
      },
    )
  })

  it('`setMode` throws an exception on unknown mode', () => {
    expect(() => nockBack.setMode('bogus')).to.throw('Unknown mode: bogus')
  })

  it('`assertScopesFinished` throws exception when Back still has pending scopes', done => {
    const fixtureName = 'good_request.json'
    const fixturePath = path.join(nockBack.fixtures, fixtureName)
    nockBack(fixtureName, async function (nockDone) {
      expect(() => this.assertScopesFinished()).to.throw(
        `["GET http://www.example.test:80/"] was not used, consider removing ${fixturePath} to rerecord fixture`,
      )
      nockDone()
      done()
    })
  })

  it('`query` returns all of the interceptors recorded to the cassette', done => {
    nockBack('good_request.json').then(({ nockDone, context }) => {
      const interceptor = context.query()
      nockDone()
      expect(interceptor.length).to.equal(1)
      expect(interceptor[0].method).to.equal('GET')
      expect(interceptor[0].uri).to.equal('/')
      expect(interceptor[0].basePath).to.equal('http://www.example.test:80')
      expect(interceptor[0].path).to.equal('/')
      expect(interceptor[0].queries).to.equal(null)
      expect(interceptor[0].counter).to.equal(1)
      expect(interceptor[0]).to.have.property('body')
      expect(interceptor[0].statusCode).to.equal(200)
      expect(interceptor[0].optional).to.equal(false)
      done()
    })
  })

  describe('wild mode', () => {
    beforeEach(() => {
      nockBack.setMode('wild')
    })

    it('should allow normal nocks to work', testNock)

    it('should enable net connect', done => {
      nock.disableNetConnect()
      nockBack.setMode('wild')
      // TODO: It would be nice if there were a cleaner way to assert that net
      // connect is allowed.
      nockBackWithFixtureLocalhost(done)
    })

    it(
      "shouldn't do anything when fixtures are present",
      nockBackWithFixtureLocalhost,
    )
  })

  describe('dryrun mode', () => {
    beforeEach(() => {
      // Manually disable net connectivity to confirm that dryrun enables it.
      nock.disableNetConnect()
      nockBack.setMode('dryrun')
    })

    it('goes to internet even when no nockBacks are running', done => {
      startHttpServer(requestListener).then(server => {
        const request = http.request(
          {
            host: 'localhost',
            path: '/',
            port: server.address().port,
          },
          response => {
            expect(response.statusCode).to.equal(217)
            done()
          },
        )

        request.on('error', () => expect.fail())
        request.end()
      })
    })

    it('normal nocks work', testNock)

    it('uses recorded fixtures', done => {
      nockBackWithFixture(done, true)
    })

    it("goes to internet, doesn't record new fixtures", done => {
      const onData = sinon.spy()

      const fixture = 'someDryrunFixture.json'
      const fixtureLoc = `${nockBack.fixtures}/${fixture}`

      expect(fs.existsSync(fixtureLoc)).to.equal(false)

      nockBack(fixture, () => {
        startHttpServer(requestListener).then(server => {
          const request = http.request(
            {
              host: 'localhost',
              path: '/',
              port: server.address().port,
            },
            response => {
              expect(response.statusCode).to.equal(217)

              response.on('data', onData)

              response.on('end', () => {
                expect(onData.called).to.equal(true)
                expect(fs.existsSync(fixtureLoc)).to.equal(false)
                done()
              })
            },
          )

          request.on('error', () => expect.fail())
          request.end()
        })
      })
    })
  })

  describe('record mode', () => {
    let fixture
    let fixtureLoc

    beforeEach(() => {
      // random fixture file so tests don't interfere with each other
      const token = crypto.randomBytes(4).toString('hex')
      fixture = `temp_${token}.json`
      fixtureLoc = path.resolve(import.meta.dirname, 'fixtures', fixture)
      nockBack.setMode('record')
    })

    afterAll(() => {
      rimraf.sync(path.resolve(import.meta.dirname, 'fixtures', 'temp_*.json'))
    })

    it('should record when configured correctly', done => {
      expect(fs.existsSync(fixtureLoc)).to.equal(false)

      nockBack(fixture, nockDone => {
        startHttpServer(requestListener).then(server => {
          const request = http.request(
            {
              host: 'localhost',
              path: '/',
              port: server.address().port,
            },
            response => {
              nockDone()

              expect(response.statusCode).to.equal(217)
              expect(fs.existsSync(fixtureLoc)).to.equal(true)
              done()
            },
          )

          request.on('error', () => expect.fail())
          request.end()
        })
      })
    })

    it('should record the expected data', done => {
      nockBack(fixture, nockDone => {
        startHttpServer(requestListener).then(server => {
          const request = http.request(
            {
              host: 'localhost',
              path: '/',
              port: server.address().port,
              method: 'GET',
            },
            response => {
              response.once('end', async () => {
                nockDone()

                const fixtureContent = JSON.parse(
                  fs.readFileSync(fixtureLoc).toString('utf8'),
                )
                expect(fixtureContent).to.have.length(1)

                const [firstFixture] = fixtureContent
                expect(firstFixture).to.include({
                  method: 'GET',
                  path: '/',
                  status: 217,
                })

                done()
              })

              response.resume()
            },
          )

          request.on('error', err => expect.fail(err.message))
          request.end()
        })
      })
    })

    // Adding this test because there was an issue when not calling
    // nock.activate() after calling nock.restore().
    it('can record twice', done => {
      expect(fs.existsSync(fixtureLoc)).to.equal(false)

      nockBack(fixture, function (nockDone) {
        startHttpServer(requestListener).then(server => {
          const request = http.request(
            {
              host: 'localhost',
              path: '/',
              port: server.address().port,
            },
            response => {
              nockDone()

              expect(response.statusCode).to.equal(217)
              expect(fs.existsSync(fixtureLoc)).to.equal(true)
              done()
            },
          )

          request.on('error', () => expect.fail())
          request.end()
        })
      })
    })

    it("shouldn't allow outside calls", done => {
      nockBack('wrong_uri.json', nockDone => {
        http
          .get('http://other.example.test', () => expect.fail())
          .on('error', async err => {
            expect(err.message).to.equal(
              'Nock: Disallowed net connect for "other.example.test:80/"',
            )
            nockDone()
            done()
          })
      })
    })

    it('should load recorded tests', done => {
      nockBack('good_request.json', function (nockDone) {
        expect(this.scopes).to.have.lengthOf.at.least(1)
        http.get('http://www.example.test/', async () => {
          this.assertScopesFinished()
          nockDone()
          done()
        })
      })
    })

    it('should filter after recording', done => {
      expect(fs.existsSync(fixtureLoc)).to.equal(false)

      // You would do some filtering here, but for this test we'll just return
      // an empty array.
      const afterRecord = () => []

      nockBack(fixture, { afterRecord }, function (nockDone) {
        startHttpServer(requestListener).then(server => {
          const request = http.request(
            {
              host: 'localhost',
              path: '/',
              port: server.address().port,
            },
            response => {
              nockDone()

              expect(response.statusCode).to.equal(217)
              expect(fs.existsSync(fixtureLoc)).to.equal(true)
              expect(this.scopes).toHaveLength(0)
              done()
            },
          )
          request.on('error', () => expect.fail())
          request.end()
        })
      })
    })

    it('should format after recording', done => {
      expect(fs.existsSync(fixtureLoc)).to.equal(false)

      const afterRecord = () => 'string-response'

      nockBack(fixture, { afterRecord }, function (nockDone) {
        startHttpServer(requestListener).then(server => {
          const request = http.request(
            {
              host: 'localhost',
              path: '/',
              port: server.address().port,
            },
            response => {
              nockDone()

              expect(response.statusCode).to.equal(217)
              expect(fs.existsSync(fixtureLoc)).to.equal(true)
              expect(fs.readFileSync(fixtureLoc, 'utf8')).to.equal(
                'string-response',
              )
              done()
            },
          )
          request.on('error', () => expect.fail())
          request.end()
        })
      })
    })

    it('should pass custom options to recorder', done => {
      nockBack(
        fixture,
        { recorder: { enable_reqheaders_recording: true } },
        nockDone => {
          startHttpServer(requestListener).then(server => {
            const request = http.request(
              {
                host: 'localhost',
                path: '/',
                port: server.address().port,
                method: 'GET',
              },
              response => {
                response.once('end', async () => {
                  nockDone()

                  const fixtureContent = JSON.parse(
                    fs.readFileSync(fixtureLoc).toString('utf8'),
                  )

                  expect(fixtureContent).to.have.length(1)
                  expect(fixtureContent[0].reqheaders).toBeTruthy()

                  done()
                })
                response.resume()
              },
            )

            request.on('error', () => expect.fail())
            request.end()
          })
        },
      )
    })
  })

  describe('update mode', () => {
    let fixture
    let fixtureLoc
    let fixturePath

    beforeEach(() => {
      // random fixture file so tests don't interfere with each other
      const token = crypto.randomBytes(4).toString('hex')
      fixture = `temp_${token}.json`
      fixtureLoc = path.resolve(import.meta.dirname, 'fixtures', fixture)
      fixturePath = path.resolve(import.meta.dirname, 'fixtures')
      nockBack.setMode('update')
      fs.copyFileSync(
        path.resolve(fixturePath, 'wrong_uri.json'),
        path.resolve(fixturePath, 'temp_wrong_uri.json'),
      )
    })

    afterAll(() => {
      rimraf.sync(path.resolve(import.meta.dirname, 'fixtures', 'temp_*.json'))
    })

    it('should record when configured correctly', done => {
      expect(fs.existsSync(fixtureLoc)).to.equal(false)

      nockBack(fixture, nockDone => {
        startHttpServer(requestListener).then(server => {
          const request = http.request(
            {
              host: 'localhost',
              path: '/',
              port: server.address().port,
            },
            response => {
              nockDone()

              expect(response.statusCode).to.equal(217)
              expect(fs.existsSync(fixtureLoc)).to.equal(true)
              done()
            },
          )

          request.on('error', () => expect.fail())
          request.end()
        })
      })
    })

    it('should record the expected data', done => {
      nockBack(fixture, nockDone => {
        startHttpServer(requestListener).then(server => {
          const request = http.request(
            {
              host: 'localhost',
              path: '/',
              port: server.address().port,
              method: 'GET',
            },
            response => {
              response.once('end', async () => {
                nockDone()

                const fixtureContent = JSON.parse(
                  fs.readFileSync(fixtureLoc).toString('utf8'),
                )
                expect(fixtureContent).to.have.length(1)

                const [firstFixture] = fixtureContent
                expect(firstFixture).to.include({
                  method: 'GET',
                  path: '/',
                  status: 217,
                })

                done()
              })

              response.resume()
            },
          )

          request.on('error', err => expect.fail(err.message))
          request.end()
        })
      })
    })

    // Adding this test because there was an issue when not calling
    // nock.activate() after calling nock.restore().
    it('can record twice', done => {
      expect(fs.existsSync(fixtureLoc)).to.equal(false)

      nockBack(fixture, function (nockDone) {
        startHttpServer(requestListener).then(server => {
          const request = http.request(
            {
              host: 'localhost',
              path: '/',
              port: server.address().port,
            },
            response => {
              nockDone()

              expect(response.statusCode).to.equal(217)
              expect(fs.existsSync(fixtureLoc)).to.equal(true)
              done()
            },
          )

          request.on('error', () => expect.fail())
          request.end()
        })
      })
    })

    it('should allow outside calls', done => {
      nockBack('temp_wrong_uri.json', nockDone => {
        startHttpServer(requestListener).then(server => {
          const request = http.request(
            {
              host: 'localhost',
              path: '/',
              port: server.address().port,
            },
            response => {
              nockDone()
              expect(response.statusCode).to.equal(217)
              expect(
                fs.existsSync(`${fixturePath}/temp_wrong_uri.json`),
              ).to.equal(true)
              done()
            },
          )

          request.on('error', () => expect.fail())
          request.end()
        })
      })
    })

    it("shouldn't load recorded tests", done => {
      fs.copyFileSync(
        path.resolve(fixturePath, 'good_request.json'),
        path.resolve(fixturePath, 'temp_good_request.json'),
      )
      nockBack('temp_good_request.json', function (nockDone) {
        expect(this.scopes).to.have.lengthOf.at.least(0)
        http
          .get('http://www.example.test/', () => {
            expect.fail()
          })
          .on('error', async () => {
            nockDone()
            done()
          })
      })
    })

    it('should filter after recording', done => {
      expect(fs.existsSync(fixtureLoc)).to.equal(false)

      // You would do some filtering here, but for this test we'll just return
      // an empty array.
      const afterRecord = () => []

      nockBack(fixture, { afterRecord }, function (nockDone) {
        startHttpServer(requestListener).then(server => {
          const request = http.request(
            {
              host: 'localhost',
              path: '/',
              port: server.address().port,
            },
            response => {
              nockDone()

              expect(response.statusCode).to.equal(217)
              expect(fs.existsSync(fixtureLoc)).to.equal(true)
              expect(this.scopes).toHaveLength(0)
              done()
            },
          )
          request.on('error', () => expect.fail())
          request.end()
        })
      })
    })

    it('should format after recording', done => {
      expect(fs.existsSync(fixtureLoc)).to.equal(false)

      const afterRecord = () => 'string-response'

      nockBack(fixture, { afterRecord }, function (nockDone) {
        startHttpServer(requestListener).then(server => {
          const request = http.request(
            {
              host: 'localhost',
              path: '/',
              port: server.address().port,
            },
            response => {
              nockDone()

              expect(response.statusCode).to.equal(217)
              expect(fs.existsSync(fixtureLoc)).to.equal(true)
              expect(fs.readFileSync(fixtureLoc, 'utf8')).to.equal(
                'string-response',
              )
              done()
            },
          )
          request.on('error', () => expect.fail())
          request.end()
        })
      })
    })

    it('should pass custom options to recorder', done => {
      nockBack(
        fixture,
        { recorder: { enable_reqheaders_recording: true } },
        nockDone => {
          startHttpServer(requestListener).then(server => {
            const request = http.request(
              {
                host: 'localhost',
                path: '/',
                port: server.address().port,
                method: 'GET',
              },
              response => {
                response.once('end', async () => {
                  nockDone()

                  const fixtureContent = JSON.parse(
                    fs.readFileSync(fixtureLoc).toString('utf8'),
                  )

                  expect(fixtureContent).to.have.length(1)
                  expect(fixtureContent[0].reqheaders).toBeTruthy()

                  done()
                })
                response.resume()
              },
            )

            request.on('error', () => expect.fail())
            request.end()
          })
        },
      )
    })
  })

  describe('lockdown mode', () => {
    beforeEach(() => {
      nockBack.setMode('lockdown')
    })

    it('normal nocks work', testNock)

    it('nock back loads scope', done => {
      nockBackWithFixture(done, true)
    })

    it('no unnocked http calls work', done => {
      const req = http.request(
        {
          host: 'other.example.test',
          path: '/',
        },
        () => expect.fail('Should not come here!'),
      )

      req.on('error', err => {
        expect(err.message.trim()).to.equal(
          'Nock: Disallowed net connect for "other.example.test:80/"',
        )
        done()
      })

      req.end()
    })

    it('fixes content-length header when JSON is reserialized', done => {
      nockBack('content_length_test.json', function (nockDone) {
        expect(this.scopes).to.have.length(1)

        const req = http.get('http://example.test/api/data', res => {
          let body = ''
          res.on('data', chunk => {
            body += chunk.toString()
          })

          res.on('end', () => {
            const contentLength = parseInt(res.headers['content-length'], 10)
            const actualLength = Buffer.byteLength(body, 'utf8')

            // The content-length should match the actual body size
            expect(contentLength).to.equal(actualLength)

            // Verify the body is valid JSON
            const parsed = JSON.parse(body)
            expect(parsed).to.deep.equal({
              name: 'John Doe',
              age: 30,
              city: 'New York',
            })

            this.assertScopesFinished()
            nockDone()
            done()
          })
        })

        req.on('error', err => {
          nockDone()
          done(err)
        })
      })
    })
  })
})
