import { pathToFileURL } from 'node:url'
import type { z } from 'zod'
import { routesFiles } from '../../core/autoload'
import { anything, type Anything } from './stand-in'

/** A route of the API and what it says it answers when all went well, by its status (201 done, 202 waiting for a yes …). */
export interface AnsweringRoute {
  readonly method: string
  readonly url: string
  readonly answers: ReadonlyMap<string, z.ZodType>
  /** What it takes: its query, its body; absent: it says nothing of them. */
  readonly querystring?: z.ZodType
  readonly body?: z.ZodType
}

const METHODS = ['get', 'post', 'put', 'patch', 'delete']

/** Every route under the API's source, read from its routes files with an app that only writes down what is registered. No server, no database. */
export async function answeringRoutes(root: string): Promise<AnsweringRoute[]> {
  const routes: AnsweringRoute[] = []
  const register = (method: string, url: string, options: Anything): void => {
    const answers = Object.entries((options?.schema?.response ?? {}) as Record<string, z.ZodType>)
    routes.push({ method, url, answers: new Map(answers.filter(([status]) => Number(status) < 300)), querystring: options?.schema?.querystring, body: options?.schema?.body })
  }
  const app: Anything = new Proxy(
    {},
    {
      get: (_target, key) => {
        if (key === 'then') return undefined
        if (key === 'hasDecorator') return () => true
        if (key === 'factoryRouteManifest') return { add: () => undefined }
        if (key === 'withTypeProvider') return () => app
        if (key === 'register') return async (plugin: Anything, options: Anything) => (typeof plugin === 'function' ? plugin(app, options ?? {}) : undefined)
        if (key === 'route') return (options: Anything) => [options.method].flat().forEach((method: string) => register(method, options.url, options))
        if (METHODS.includes(String(key))) return (url: string, options: Anything) => register(String(key).toUpperCase(), url, options)
        return anything
      },
    },
  )
  for (const file of routesFiles(root)) {
    const loaded = (await import(pathToFileURL(file).href)) as { default: (app: Anything, options: object) => Promise<void> }
    await loaded.default(app, {})
  }
  return routes
}

/** The route an address belongs to: the one with the fewest parameters of those that fit. */
export function routeOf(routes: readonly AnsweringRoute[], method: string, path: string): AnsweringRoute | undefined {
  const parts = path.split('/')
  const parameters = (route: AnsweringRoute) => (route.url.match(/:/g) ?? []).length
  return routes
    .filter((route) => route.method === method && route.url.split('/').length === parts.length && route.url.split('/').every((part, index) => part.startsWith(':') || part === parts[index]))
    .sort((a, b) => parameters(a) - parameters(b))[0]
}
