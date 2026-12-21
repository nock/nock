import { expect } from 'vitest'
import undici from 'undici'
import nock from '../index.ts'
import { startHttpServer } from './servers/index.js'

describe('Undici', () => {
  it('GET request with query and response headers', async () => {
    nock('http://example.test')
      .get('/test')
      .query({ a: 1 })
      .reply(200, 'OK', { test: 'header' })
    const response = await undici.request('http://example.test/test', {
      query: { a: 1 },
    })

    expect(response).to.deep.include({
      statusCode: 200,
      headers: { test: 'header' },
    })
    expect(await response.body.text()).to.equal('OK')
  })

  it('GET request with query in path', async () => {
    const scope = nock('http://example.test')
      .get('/test')
      .query({ a: 1 })
      .reply(200)

    await undici.request('http://example.test/test?a=1')

    scope.done()
  })

  it('POST request', async () => {
    let requestBody
    nock('http://example.test')
      .post('/test', body => {
        requestBody = body
        return true
      })
      .reply(200)
    const response = await undici.request('http://example.test/test', {
      method: 'POST',
      body: 'test',
    })

    expect(response.statusCode).to.equal(200)
    expect(requestBody).to.equal('test')
  })

  it('POST using fetch', async () => {
    let requestBody
    nock('http://example.test')
      .post('/test', body => {
        requestBody = body
        return true
      })
      .reply(200)
    const response = await undici.fetch('http://example.test/test', {
      method: 'POST',
      body: 'test',
    })

    expect(response.status).to.equal(200)
    expect(requestBody).to.equal('test')
  })

  it('GET using fetch', async () => {
    nock('http://example.test').get('/test').reply(200)
    const response = await undici.fetch('http://example.test/test', {
      method: 'GET',
    })

    expect(response.status).to.equal(200)
  })

  it('forward request if no mock', async () => {
    const { origin } = await startHttpServer((request, response) => {
      response.write('live')
      response.end()
    })

    const { statusCode } = await undici.request(origin)
    expect(statusCode).to.equal(200)
  })
})
