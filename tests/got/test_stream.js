import events from 'node:events'
import http from 'node:http'
import path from 'node:path'
import stream from 'node:stream'
import util from 'node:util'
import { expect } from 'vitest'
import sinon from 'sinon'
import nock from '../../index.ts'
import got from './got_client.js'

const textFilePath = path.resolve(
  import.meta.dirname,
  '../assets/reply_file_1.txt',
)

it('reply with file and pipe response', done => {
  const scope = nock('http://example.test')
    .get('/')
    .replyWithFile(200, textFilePath)

  let text = ''
  const fakeStream = new stream.Stream()
  fakeStream.writable = true
  fakeStream.write = d => {
    text += d
  }
  fakeStream.end = () => {
    expect(text).to.equal('Hello from the file!')
    scope.done()
    done()
  }

  got.stream('http://example.test/').pipe(fakeStream)
})

// TODO Convert to async / got.
it('pause response after data', done => {
  const response = new stream.PassThrough()
  const scope = nock('http://example.test')
    .get('/')
    // Node does not pause the 'end' event so we need to use a stream to simulate
    // multiple 'data' events.
    .reply(200, response)

  // We have to push the first bytes so Node will emit the response event
  response.push('start')

  http.get('http://example.test', res => {
    const didTimeout = sinon.spy()

    setTimeout(() => {
      didTimeout()
      res.resume()
    }, 200)

    res.once('data', () => res.pause())

    res.on('end', () => {
      expect(didTimeout.calledOnce).to.equal(true)
      scope.done()
      done()
    })

    // Manually simulate multiple 'data' events.
    response.emit('data', 'one')
    setTimeout(() => {
      response.emit('data', 'two')
      response.end()
    }, 0)
  })
})

// https://github.com/nock/nock/issues/1493
it("response has 'complete' property and it's true after end", done => {
  const response = new stream.PassThrough()
  const scope = nock('http://example.test')
    .get('/')
    // Node does not pause the 'end' event so we need to use a stream to simulate
    // multiple 'data' events.
    .reply(200, response)

  // We have to push the first bytes so Node will emit the response event
  response.push('start')

  http.get('http://example.test', res => {
    const onData = sinon.spy()

    res.on('data', onData)

    res.on('end', () => {
      expect(onData.called).to.equal(true)
      expect(res.complete).to.equal(true)
      scope.done()
      done()
    })

    response.end()
  })
})

// TODO Convert to async / got.
it('response pipe', done => {
  const dest = (() => {
    function Constructor() {
      events.EventEmitter.call(this)

      this.buffer = Buffer.alloc(0)
      this.writable = true
    }

    util.inherits(Constructor, events.EventEmitter)

    Constructor.prototype.end = function () {
      this.emit('end')
    }

    Constructor.prototype.write = function (chunk) {
      const buf = Buffer.alloc(this.buffer.length + chunk.length)

      this.buffer.copy(buf)
      chunk.copy(buf, this.buffer.length)

      this.buffer = buf

      return true
    }

    return new Constructor()
  })()

  const scope = nock('http://example.test').get('/').reply(200, 'nobody')

  http.get(
    {
      host: 'example.test',
      path: '/',
    },
    res => {
      const onPipeEvent = sinon.spy()

      dest.on('pipe', onPipeEvent)

      dest.on('end', () => {
        scope.done()
        expect(onPipeEvent.calledOnce).to.equal(true)
        expect(dest.buffer.toString()).to.equal('nobody')
        done()
      })

      res.pipe(dest)
    },
  )
})

// TODO Convert to async / got.
it('response pipe without implicit end', done => {
  const dest = (() => {
    function Constructor() {
      events.EventEmitter.call(this)

      this.buffer = Buffer.alloc(0)
      this.writable = true
    }

    util.inherits(Constructor, events.EventEmitter)

    Constructor.prototype.end = function () {
      this.emit('end')
    }

    Constructor.prototype.write = function (chunk) {
      const buf = Buffer.alloc(this.buffer.length + chunk.length)

      this.buffer.copy(buf)
      chunk.copy(buf, this.buffer.length)

      this.buffer = buf

      return true
    }

    return new Constructor()
  })()

  const scope = nock('http://example.test').get('/').reply(200, 'nobody')

  http.get(
    {
      host: 'example.test',
      path: '/',
    },
    res => {
      dest.on('end', () => expect.fail('should not call end implicitly'))

      res.on('end', () => {
        scope.done()
        done()
      })

      res.pipe(dest, { end: false })
    },
  )
})

it('response is streams2 compatible', done => {
  const responseText = 'streams2 streams2 streams2'
  nock('http://example.test').get('/somepath').reply(200, responseText)

  http
    .request(
      {
        host: 'example.test',
        path: '/somepath',
      },
      function (res) {
        res.setEncoding('utf8')

        let body = ''

        res.on('readable', function () {
          let buf
          while ((buf = res.read())) body += buf
        })

        res.once('end', function () {
          expect(body).to.equal(responseText)
          done()
        })
      },
    )
    .end()
})

// https://github.com/nock/nock/issues/193
it('response readable pull stream works as expected', done => {
  nock('http://example.test')
    .get('/ssstream')
    .reply(200, 'this is the response body yeah')

  const req = http.request(
    {
      host: 'example.test',
      path: '/ssstream',
      port: 80,
    },
    res => {
      let ended = false
      let responseBody = ''
      expect(res.statusCode).to.equal(200)
      res.on('readable', function () {
        let chunk
        while ((chunk = res.read()) !== null) {
          responseBody += chunk.toString()
        }
        if (chunk === null && !ended) {
          ended = true
          expect(responseBody).to.equal('this is the response body yeah')
          done()
        }
      })
    },
  )

  req.end()
})
